import { describe, expect, it } from "vitest";
import type { FieldDefinition, RecordData } from "../records/contract";
import { leadsMetadata } from "../records/fixture/metadata";
import {
  type CanvasReader,
  definitionForEditor,
  definitionForViewer,
  fieldsOf,
  unseal,
} from "./access";
import { build, type Draft, field, row, stack } from "./build";
import { assertReferences, assertRequiredFormFields, parseEditorDefinition } from "./check";
import { contrast, groundOf, weakContrast } from "./contrast";
import {
  CANVAS_LIMITS,
  type CanvasDefinition,
  type CanvasRule,
  emptyDefinition,
  LIST_STYLES,
} from "./model";
import { DEFAULT_PRINT, printGeometry } from "./print";
import { READY_LIST_MODULES, readyList } from "./ready-lists";
import { canvasState, shownByRule } from "./rules";

const DETAIL = { kind: "detail", listStyle: null } as const;
const PAGE = emptyDefinition(DETAIL).page;
const design = (parts: Draft[], rules: CanvasRule[] = []) => build(PAGE, parts, rules);
const text = (value: string): Draft => ({ type: "text", content: { text: value } });
const rule = (over: Partial<CanvasRule>): CanvasRule => ({
  id: "pr1",
  name: "Rule",
  active: true,
  criteria: { field: "Company", comparator: "equal", value: "Acme" },
  targets: ["p1"],
  effect: { kind: "hide" },
  ...over,
});
const reader = (over: Partial<CanvasReader> = {}): CanvasReader => ({
  readable: new Set(["Company", "Phone", "Owner"]),
  hidden: new Set(["Email"]),
  hiddenNames: ["Email", "E-posta"],
  opensList: (id) => id !== "deals",
  ...over,
});
const fields = new Map<string, FieldDefinition>(
  leadsMetadata.fields.map((item) => [item.apiName, item]),
);
const runtime = {
  userId: "u",
  now: new Date("2026-06-01T00:00:00Z"),
  timeZone: "UTC",
} as Parameters<typeof canvasState>[2];
const lead = (values: Record<string, unknown>) => ({ id: "1", fields: values }) as RecordData;

describe("what a design may hold", () => {
  const good = design([row([field("Company"), text("Hello")])]);
  const parse = (value: unknown) => parseEditorDefinition(value, DETAIL);

  it("accepts its own shape", () => expect(parse(good)).toEqual(good));

  it.each([
    ["style text", { css: "background: url(https://x.test)" }],
    ["an address as a fill", { background: "url(https://x.test)" }],
    ["a named colour", { color: "red" }],
    ["a size outside the limits", { fontSize: 900 }],
    ["a class name", { className: "fixed" }],
  ])("refuses %s in a style", (_name, style) => {
    const nodes = { ...good.nodes, p3: { ...good.nodes.p3, style } };
    expect(() => parse({ ...good, nodes })).toThrow("not a valid design");
  });

  it.each([
    ["an unknown kind of part", { id: "p3", type: "html", html: "<b>x</b>" }],
    ["an unknown key", { ...good.nodes.p3, onClick: "alert(1)" }],
    ["an icon that is not in the list", { id: "p3", type: "icon", icon: "../x", size: 20 }],
  ])("refuses %s", (_name, part) => {
    expect(() => parse({ ...good, nodes: { ...good.nodes, p3: part } })).toThrow(
      "not a valid design",
    );
  });

  it("refuses parts that hang twice, nowhere or in a circle", () => {
    expect(() => parse({ ...good, root: ["p1", "p1"] })).toThrow("not complete");
    expect(() => parse({ ...good, root: [] })).toThrow("not complete");
    expect(() => parse({ ...good, root: ["p1", "p9"] })).toThrow("not complete");
    const circle = { ...good.nodes, p1: { ...good.nodes.p1, children: ["p1"] } };
    expect(() => parse({ ...good, nodes: circle })).toThrow("not complete");
  });

  it("does not take a built-in property for a part", () => {
    expect(() => parse({ ...good, root: ["constructor"] })).toThrow("not a valid design");
  });

  it("refuses a part where it cannot lie", () => {
    const related = design([{ type: "related", list: "notes" }]);
    expect(() => parseEditorDefinition(related, { kind: "list", listStyle: "tile" })).toThrow(
      "cannot lie",
    );
    expect(() => parseEditorDefinition(good, { kind: "list", listStyle: "table" })).toThrow(
      "cannot lie",
    );
  });

  it("limits the number and the depth of the parts", () => {
    const many = design(Array.from({ length: CANVAS_LIMITS.parts + 1 }, () => text("x")));
    expect(() => parse(many)).toThrow("at most 500 parts");
    let deep = stack([]);
    for (let level = 0; level < CANVAS_LIMITS.depth; level += 1) deep = stack([deep]);
    expect(() => parse(design([deep]))).toThrow("too deeply");
  });

  it("refuses new references to unknown fields and keeps old ones", () => {
    const gone = design([field("Gone")]);
    expect(() => assertReferences(gone, null, fields)).toThrow("does not exist");
    expect(() => assertReferences(gone, gone, fields)).not.toThrow();
    const bad = design(
      [field("Company")],
      [rule({ criteria: { field: "Gone", comparator: "equal", value: "" } })],
    );
    expect(() => assertReferences(bad, null, fields)).toThrow("condition of the rule");
    expect(() => assertReferences(bad, bad, fields)).not.toThrow();
  });
});

describe("what a viewer gets", () => {
  const view = (definition: CanvasDefinition, over?: Partial<CanvasReader>) =>
    definitionForViewer(definition, reader(over));

  it("leaves out hidden fields, their captions and the containers made for them", () => {
    const made = design([
      {
        type: "section",
        title: { text: "Private contact" },
        children: [text("Reach them here"), field("Email", { caption: { text: "Secret" } })],
      },
      row([field("Phone"), text("E-posta:")]),
    ]);
    const shown = view(made);
    expect(JSON.stringify(shown)).not.toMatch(/Private|Reach|Secret|E-posta|Email/);
    expect(shown.root).toHaveLength(1);
    expect(fieldsOf(shown)).toEqual(["Phone"]);
  });

  it("leaves out related lists of closed modules", () => {
    const shown = view(
      design([
        { type: "related", list: "deals" },
        { type: "related", list: "notes" },
      ]),
    );
    expect(Object.values(shown.nodes)).toEqual([expect.objectContaining({ list: "notes" })]);
  });

  it("keeps an empty box and drops the administrator's names", () => {
    const shown = view(design([stack([], { name: "Mail of the boss" }), text("Hi")]));
    expect(shown.root).toHaveLength(2);
    expect(JSON.stringify(shown)).not.toContain("boss");
  });

  it("never tells by a rule what a hidden field holds", () => {
    const onEmail = { field: "Email", comparator: "is_not_empty", value: "" } as const;
    const parts = [text("VIP"), field("Phone")];
    for (const kind of ["show", "hide"] as const) {
      const shown = view(design(parts, [rule({ criteria: onEmail, effect: { kind } })]));
      expect(shown.rules).toEqual([]);
      expect(JSON.stringify(shown)).not.toContain("VIP");
    }
    const styled = view(
      design(parts, [
        rule({ criteria: onEmail, effect: { kind: "style", style: { italic: true } } }),
      ]),
    );
    expect(styled.rules).toEqual([]);
    expect(styled.root).toHaveLength(2);
  });

  it("ignores a rule on a field that is gone", () => {
    const gone = rule({ criteria: { field: "Gone", comparator: "equal", value: "" } });
    const shown = view(design([text("Stays")], [gone]));
    expect(shown.rules).toEqual([]);
    expect(shown.root).toHaveLength(1);
  });
});

describe("what an editor gets", () => {
  it("seals what the person may not see and puts it back on save", () => {
    const stored = design(
      [row([field("Email", { caption: { text: "Secret" } }), field("Phone")])],
      [rule({ criteria: { field: "Email", comparator: "is_empty", value: "" } })],
    );
    const open = definitionForEditor(stored, reader());
    expect(JSON.stringify(open)).not.toMatch(/Email|Secret/);
    expect(parseEditorDefinition(open, DETAIL)).toEqual(open);
    expect(unseal(open, stored)).toEqual(stored);
  });

  it("drops a sealed part nobody stored", () => {
    const made = {
      ...emptyDefinition(DETAIL),
      root: ["p1", "p2"],
      nodes: {
        p1: { id: "p1", type: "sealed" as const },
        p2: { id: "p2", type: "text" as const, content: { text: "x" } },
      },
    };
    expect(unseal(made, null).root).toEqual(["p2"]);
  });
});

describe("rules", () => {
  const made = design(
    [text("One"), text("Two")],
    [
      rule({ effect: { kind: "show" } }),
      rule({ id: "pr2", targets: ["p2"], effect: { kind: "style", style: { weight: 700 } } }),
    ],
  );
  it("shows, hides and styles by the record", () => {
    const acme = canvasState(made, lead({ Company: "Acme" }), runtime, fields);
    expect([...acme.hidden]).toEqual([]);
    expect(acme.styles.get("p2")).toEqual({ weight: 700 });
    expect([...shownByRule(made, acme)]).toEqual(["p1"]);
    const other = canvasState(made, lead({ Company: "Other" }), runtime, fields);
    expect([...other.hidden]).toEqual(["p1"]);
    expect(other.styles.size).toBe(0);
  });
  it("lets hide win over show", () => {
    const both = design([text("One")], [rule({ effect: { kind: "show" } }), rule({ id: "pr2" })]);
    expect(canvasState(both, lead({ Company: "Acme" }), runtime, fields).hidden.has("p1")).toBe(
      true,
    );
  });
});

describe("contrast", () => {
  it("measures as WCAG does", () => {
    expect(contrast("#000000", "#ffffff")).toBe(21);
    expect(weakContrast("#777777", ["#ffffff"], {})).toBe(4.4);
    expect(weakContrast("#777777", ["#ffffff"], { fontSize: 24 })).toBeNull();
    expect(weakContrast("#ffffff", ["#1d4ed8", "#ffff00"], {})).toBe(1);
  });
  it("takes the nearest fill", () => {
    expect(groundOf([{}, { background: "#111111" }], PAGE)).toEqual(["#111111"]);
    expect(groundOf([undefined], PAGE)).toEqual([PAGE.style?.background]);
  });
});

describe("ready-made lists", () => {
  it("places the lead details in reading order for each prepared layout", () => {
    const fields = leadsMetadata.fields.map(({ apiName }) => apiName);
    expect(fieldsOf(readyList("Leads", "custom", fields))).toEqual([
      "Full_Name",
      "Lead_Status",
      "Designation",
      "Company",
      "Email",
      "Phone",
      "Lead_Source",
      "Industry",
      "Owner",
      "Created_Time",
    ]);
    expect(fieldsOf(readyList("Leads", "tile", fields))).toEqual([
      "Full_Name",
      "Lead_Status",
      "Designation",
      "Company",
      "Industry",
      "Email",
      "Phone",
      "Lead_Source",
    ]);
    expect(fieldsOf(readyList("Leads", "table", fields)).slice(0, 3)).toEqual([
      "Full_Name",
      "Designation",
      "Lead_Status",
    ]);
  });

  it.each(
    READY_LIST_MODULES.flatMap((module) => LIST_STYLES.map((style) => [module, style] as const)),
  )("%s as %s is a valid design", (module, listStyle) => {
    const names = ["Full_Name", "Company", "Account_Name", "Deal_Name", "Product_Name", "Owner"];
    const made = readyList(module, listStyle, names);
    expect(made.root.length).toBeGreaterThan(0);
    expect(parseEditorDefinition(made, { kind: "list", listStyle })).toEqual(made);
    expect(fieldsOf(made).every((name) => names.includes(name))).toBe(true);
  });
});

describe("form and print definitions", () => {
  const form = { kind: "form", listStyle: null } as const;
  const print = { kind: "print", listStyle: null } as const;

  it("allows styles for input states only in a form and requires one part per field", () => {
    const input = field("Company", { states: { focus: { color: "#002244" } } });
    const layout = build(emptyDefinition(form).page, [input]);
    expect(parseEditorDefinition(layout, form)).toEqual(layout);
    expect(() => parseEditorDefinition(layout, DETAIL)).toThrow("not a valid design");
    expect(() => parseEditorDefinition(build(layout.page, [input, input]), form)).toThrow();
    expect(() =>
      parseEditorDefinition(design([{ type: "related", list: "notes" }]), form),
    ).toThrow();
  });

  it("names required editable fields excluded from the published form", () => {
    const required = [...fields.values()]
      .filter(({ apiName }) => ["Company", "Last_Name"].includes(apiName))
      .map((item) => ({ ...item, required: true, readOnly: false }));
    const incomplete = design([field("Company"), { ...field("Last_Name"), hidden: true }]);
    expect(() => assertRequiredFormFields(incomplete, required)).toThrow("Last Name");
    expect(() =>
      assertRequiredFormFields(design([field("Company"), field("Last_Name")]), required),
    ).not.toThrow();
  });

  it("cuts fields and related lists hidden by permission from both kinds", () => {
    const input = build(emptyDefinition(form).page, [field("Company"), field("Email")]);
    const page = build(emptyDefinition(print).page, [
      field("Company"),
      field("Email"),
      { type: "related", list: "deals" },
    ]);
    for (const layout of [input, page]) {
      const visible = definitionForViewer(layout, reader());
      expect(fieldsOf(visible)).toEqual(["Company"]);
      expect(Object.values(visible.nodes)).toHaveLength(1);
    }
  });

  it("validates paper and modes and sizes a thirty-label sheet", () => {
    const page = emptyDefinition(print);
    expect(parseEditorDefinition(page, print)).toEqual(page);
    expect(() =>
      parseEditorDefinition(
        {
          ...page,
          page: {
            ...page.page,
            print: { ...DEFAULT_PRINT, mode: "grid" },
          },
        },
        print,
      ),
    ).toThrow();
    expect(printGeometry({ ...DEFAULT_PRINT, paper: "letter-30", mode: "grid" })).toMatchObject({
      columns: 3,
      rows: 10,
      itemWidth: 66.675,
      itemHeight: 25.4,
    });
  });
});
