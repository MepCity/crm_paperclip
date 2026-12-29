import { describe, expect, it } from "vitest";
import { build, type Draft, row } from "../canvas/build";
import { ExpressionError, fillAddress, fillTemplate, parseTemplate, pathsIn } from "./expressions";
import {
  argumentValues,
  type ComponentDefinition,
  type ComponentElement,
  type ComponentQuery,
  componentChanges,
  componentDefinitionSchema,
  componentProblems,
  emptyComponent,
  missingArguments,
} from "./model";

const scope = {
  search: { value: "Ada" },
  stock: { result: [{ Name: "Pen", Owner: { id: "1", name: "Ali" } }], count: 1 },
  tags: ["a", "b"],
  none: null,
  zero: 0,
};

describe("expressions", () => {
  it("fills in values and lists, and leaves out what is not there", () => {
    const cases: [string, string][] = [
      ["Hello {{ search.value }}!", "Hello Ada!"],
      ["{{stock.result[0].Name}}/{{ stock.count }}", "Pen/1"],
      ["{{ stock.result[0]['Owner'] }}", "Ali"],
      ["{{ stock.result[4].Name }}", ""],
      ["{{ none || 'nobody' }} {{ nothing.at.all || 7 }}", "nobody 7"],
      ["{{ zero || 5 }}", "0"],
      ["{{ tags }}", "a, b"],
      ["no expression }} here", "no expression }} here"],
    ];
    for (const [text, expected] of cases) expect(fillTemplate(text, scope), text).toBe(expected);
  });

  it("reaches nothing but the values themselves", () => {
    for (const text of [
      "{{ search.constructor }}",
      "{{ constructor.name }}",
      "{{ tags.map }}",
      "{{ __proto__ }}",
      "{{ search['__proto__'] }}",
      "{{ search.value.constructor }}",
    ])
      expect(fillTemplate(text, scope), text).toBe("");
  });

  it("refuses everything that is more than a name", () => {
    for (const text of [
      "{{ alert(1) }}",
      "{{ a + b }}",
      "{{ a b }}",
      "{{ a. }}",
      "{{ .a }}",
      "{{ || a }}",
      "{{ }}",
      "{{ a",
      "{{ a = 1 }}",
      "{{ `x` }}",
      "{{ a.'b' }}",
      "{{ [0] }}",
    ]) {
      expect(() => parseTemplate(text), text).toThrow(ExpressionError);
      // A draft shows it as it was typed.
      expect(fillTemplate(text, scope)).toBe(text);
    }
  });

  it("reads a long text at once", () => {
    const start = performance.now();
    expect(() => parseTemplate(`{{ ${" ".repeat(1900)}! }}`)).toThrow();
    fillTemplate("{{ a.b || 'c' }}".repeat(120), scope);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("keeps a value inside its place in an address", () => {
    const evil = { q: "a&b=c#d/../e", site: "https://example.com/x?y=1" };
    expect(fillAddress("https://example.com/?q={{ q }}", evil)).toBe(
      "https://example.com/?q=a%26b%3Dc%23d%2F..%2Fe",
    );
    expect(fillAddress("{{ site }}", evil)).toBe(evil.site);
  });

  it("tells which names a text uses", () => {
    expect(pathsIn("{{ a.b[0] || c }} {{ 'd' }}")).toEqual([["a", "b", 0], ["c"]]);
  });
});

const element = (item: ComponentElement): Draft => ({ type: "element", element: item });
const input = (key: string): Draft =>
  element({ kind: "input", key, label: { text: key }, input: "text", options: [], start: "" });
const query = (name: string, params: Record<string, string> = {}): ComponentQuery => ({
  ...{ name, query: "Stock", params, run: "auto", onLoad: true, delay: 0 },
});
const component = (
  parts: readonly Draft[],
  more: Partial<ComponentDefinition> = {},
): ComponentDefinition => ({
  ...emptyComponent(),
  design: build({ gap: 8, maxWidth: null }, parts),
  ...more,
});
const table = (name: string): Draft =>
  element({ kind: "table", key: "rows", query: name, columns: [], rows: 10 });
const text = (value: string): Draft => ({ type: "text", content: { text: value } });

describe("a component", () => {
  it("has a shape of its own: no fields, no pictures, no rules, no markup", () => {
    const good = component([row([input("search")]), table("stock")], { queries: [query("stock")] });
    expect(componentDefinitionSchema.safeParse(good).success).toBe(true);
    const bad: unknown[] = [
      component([{ type: "field", field: "Company", label: "top" }]),
      component([{ type: "button", action: "edit", look: "link" }]),
      { ...good, script: "alert(1)" },
      component([element({ kind: "html", html: "<b>" } as never)]),
      { ...good, design: { ...good.design, root: [] } },
      { ...good, queries: [query("Not a name")] },
    ];
    for (const item of bad) expect(componentDefinitionSchema.safeParse(item).success).toBe(false);
  });

  it("reads older designs and retains the marker for deliberately chosen colors", () => {
    const themed = component([text("Records")]);
    const { explicitColors, ...legacy } = themed;
    expect(componentDefinitionSchema.parse(legacy)).toEqual(legacy);
    expect(componentDefinitionSchema.parse(themed).explicitColors).toBe(true);
    expect(explicitColors).toBe(true);
  });

  it("is ready when every name, query and action leads somewhere", () => {
    const ready = component(
      [
        input("search"),
        text("Hi {{ user.name }}, {{ stock.count }} {{ owner }}"),
        table("stock"),
        element({
          ...{ kind: "button", label: { text: "Again" }, look: "primary" },
          actions: [
            { do: "run", query: "stock" },
            { do: "set", input: "search", value: "" },
          ],
        }),
      ],
      {
        queries: [query("stock", { text: "{{ search.value }}" })],
        variables: [{ name: "owner", label: "Owner", type: "text", required: false, sample: "" }],
      },
    );
    expect(componentProblems(ready)).toEqual([]);
  });

  it("says what is missing and where", () => {
    const codes = (definition: ComponentDefinition) =>
      componentProblems(definition).map(({ code, name }) => `${code}:${name}`);
    const button = (...actions: never[]) =>
      element({ kind: "button", label: { text: "Go" }, look: "link", actions });
    expect(codes(emptyComponent())).toEqual(["empty:"]);
    expect(codes(component([input("user")]))).toEqual(["nameTaken:user"]);
    expect(codes(component([text("{{ nobody.value }} {{ a( }}")]))).toEqual(["badExpression:a("]);
    expect(codes(component([text("{{ nobody.value }}")]))).toEqual(["unknownName:nobody"]);
    expect(codes(component([table("")]))).toEqual(["noQuery:rows"]);
    expect(codes(component([button()]))).toEqual(["noAction:Go"]);
    expect(codes(component([button({ do: "set", input: "x", value: "" } as never)]))).toEqual([
      "noInput:Go",
    ]);
    // biome-ignore lint/suspicious/noExplicitAny: an address typed by a person
    const link = { do: "link", address: "javascript:alert(1)" } as any as never;
    expect(codes(component([button(link)]))).toEqual(["address:Go"]);
  });

  it("finds queries that would start each other for ever", () => {
    const circle = [
      query("one", { a: "{{ two.count }}" }),
      query("two", { a: "{{ one.count }}" }),
      query("three", { a: "{{ one.count }}" }),
    ];
    const loops = (queries: ComponentQuery[]) =>
      componentProblems(component([text("x")], { queries }))
        .filter(({ code }) => code === "loop")
        .map(({ name }) => name);
    expect(loops(circle)).toEqual(["one", "two"]);
    // One that waits for a button breaks the circle.
    const [one, two] = circle as [ComponentQuery, ComponentQuery];
    expect(loops([one, { ...two, run: "event", onLoad: false }])).toEqual([]);
    // Unless both run when the page opens: each would wait for the answer of the other.
    const opening = { ...two, run: "event", onLoad: true } as const;
    expect(loops([{ ...one, onLoad: true }, opening])).toEqual(["one", "two"]);
    // A button that goes on from its own last answer waits for nothing.
    const more = {
      ...query("more", { a: "{{ more.count }}" }),
      run: "event",
      onLoad: true,
    } as const;
    expect(loops([more])).toEqual([]);
  });

  it("lists what publishing changes, whatever order the keys come back in", () => {
    const before = component([input("search"), text("Old")], { queries: [query("stock")] });
    const mixed = JSON.parse(
      JSON.stringify(before, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    ) as ComponentDefinition;
    const nameOf = (part: { id: string }) => part.id;
    expect(componentChanges(before, mixed, nameOf)).toEqual([]);
    const after = component([text("New"), row([])], { queries: [query("sales")] });
    expect(componentChanges(before, after, nameOf)).toEqual([
      { what: "part", how: "changed", name: "p1" },
      { what: "part", how: "changed", name: "p2" },
      { what: "query", how: "added", name: "sales" },
      { what: "query", how: "removed", name: "stock" },
      { what: "layout", how: "changed", name: "" },
    ]);
    expect(componentChanges(null, before, nameOf).every(({ how }) => how === "added")).toBe(true);
  });

  it("gives variables values of their type and asks for the mandatory ones", () => {
    const variables = [
      { name: "count", label: "Count", type: "number", required: true, sample: "" },
      { name: "open", label: "Open", type: "boolean", required: false, sample: "" },
      { name: "city", label: "City", type: "text", required: false, sample: "" },
    ] as const;
    expect(argumentValues(variables, { count: "12", open: "true", other: "x" })).toEqual({
      ...{ count: 12, open: true, city: null },
    });
    expect(argumentValues(variables, { count: "many" }).count).toBeNull();
    expect(missingArguments(variables, {}).map(({ name }) => name)).toEqual(["count"]);
    expect(missingArguments(variables, { count: { kind: "text", text: " " } })).toHaveLength(1);
    expect(missingArguments(variables, { count: { kind: "field", field: "Size" } })).toEqual([]);
  });
});
