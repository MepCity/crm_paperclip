import {
  INVENTORY_TEMPLATE_MODULES,
  type TemplateDefinition,
  templateDefinitionSchema,
} from "@crm/core/inventory-templates/model";
import { mergeToken } from "@crm/core/mail/merge";
import { expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { fieldsFor, unknownFields } from "./fields";
import { DESIGNS, designOf, MERGE_DESIGNS, mergeDesignOf, mergeStartOf, startOf } from "./gallery";
import { startHistory, stepHistory } from "./history";
import { newBlock, resizeTable } from "./new-block";
import { fileNameOf } from "./port";
import { createTestPort } from "./testing-port";

const languages = ["en", "tr"] as const;

it.each(INVENTORY_TEMPLATE_MODULES)(
  "starts %s with templates that can be saved",
  async (module) => {
    const { fields } = await createTestPort().listFields(module);
    for (const language of languages) {
      const t = translator(language);
      const starts: TemplateDefinition[] = [
        ...DESIGNS.map((design) => designOf(design, module, t)),
        startOf("html", module),
        startOf("text", module),
      ];
      for (const start of starts) {
        const checked = templateDefinitionSchema.safeParse(start);
        expect(checked.error?.issues ?? []).toEqual([]);
        // Nothing of the design is lost when the server cleans it.
        expect(checked.data).toEqual(start);
        expect(unknownFields(start, fields, module)).toEqual([]);
      }
    }
  },
);

it.each(languages)("starts a letter in %s with templates that can be saved", async (language) => {
  const { fields } = await createTestPort().listFields("Contacts");
  const t = translator(language);
  const starts: TemplateDefinition[] = [
    ...MERGE_DESIGNS.map((design) => mergeDesignOf(design, t)),
    mergeStartOf("html", t),
    mergeStartOf("text", t),
  ];
  for (const start of starts) {
    const checked = templateDefinitionSchema.safeParse(start);
    expect(checked.error?.issues ?? []).toEqual([]);
    expect(checked.data).toEqual(start);
    expect(unknownFields(start, fields, "Contacts")).toEqual([]);
    expect(JSON.stringify(start)).not.toMatch(/\[(name|company)\]/);
  }
});

it("makes every block of the palette in a form that can be saved", () => {
  const t = translator("tr");
  const types = [
    ...(["text", "image", "logo", "line", "spacer", "field", "address", "table"] as const),
    ...(["products", "totals", "signature", "pageBreak", "columns"] as const),
  ];
  const body = types.map((type) => newBlock(type, "Quotes", t));
  const definition = { ...designOf("blank", "Quotes", t), body };
  expect(templateDefinitionSchema.safeParse(definition).error?.issues ?? []).toEqual([]);
});

it("accepts old templates and the two amount styles with or without bold names", () => {
  const definition = designOf("blank", "Quotes", translator("en"));
  const block = newBlock("products", "Quotes", translator("en"));
  const legacy = { ...definition, body: [block] };
  expect(templateDefinitionSchema.parse(legacy)).toEqual(legacy);
  for (const amountFormat of ["crm", "symbolAfter"] as const) {
    const now = {
      ...legacy,
      page: { ...legacy.page, amountFormat },
      body: [{ ...block, boldProductName: true }],
    };
    expect(templateDefinitionSchema.parse(now)).toEqual(now);
  }
  expect(
    templateDefinitionSchema.safeParse({
      ...legacy,
      page: { ...legacy.page, amountFormat: "other" },
    }).success,
  ).toBe(false);
});

it("checks a date presentation against the picker fields", () => {
  const t = translator("en");
  const fields = [
    { module: "Quotes", name: "Created_Time", label: "Created Time" },
    { module: "Quotes", name: "Created_Time:date", label: "Created Time" },
    { module: "Quotes", name: "Subject", label: "Subject" },
  ];
  const definition = templateDefinitionSchema.parse({
    ...designOf("blank", "Quotes", t),
    body: [
      { ...newBlock("field", "Quotes", t), field: "Quotes.Created_Time:date" },
      {
        ...newBlock("text", "Quotes", t),
        id: "unknown",
        html: `<p>${mergeToken("Quotes", "Subject:date")}</p>`,
      },
    ],
  });
  expect(unknownFields(definition, fields, "Quotes")).toEqual([
    { path: "Quotes.Subject:date", zone: "body", blockId: "unknown" },
  ]);
});

it("finds fields that do not exist or cannot stand where they are", async () => {
  const t = translator("en");
  const { fields } = await createTestPort().listFields("Quotes");
  const text = (id: string, html: string) => ({
    ...newBlock("text", "Quotes", t),
    id,
    html,
  });
  const token = (path: string) => `\${${path}}`;
  const definition = {
    ...designOf("blank", "Quotes", t),
    body: [
      text("a", `${token("Quotes.Gone")} ${token("Quotes.Subject")}`),
      text("b", token("Page.Number")),
      text("c", token("Products.Quantity")),
    ],
    footer: [text("d", token("Page.Number"))],
  } as TemplateDefinition;
  expect(unknownFields(definition, fields, "Quotes")).toEqual([
    { path: "Quotes.Gone", zone: "body", blockId: "a" },
    { path: "Page.Number", zone: "body", blockId: "b" },
    { path: "Products.Quantity", zone: "body", blockId: "c" },
  ]);
  const sources = (kind: "design" | "html", zone: "body" | "footer") => [
    ...new Set(fieldsFor(fields, kind, zone, "Quotes").map(({ module }) => module)),
  ];
  expect(sources("design", "body")).not.toContain("Page");
  expect(sources("design", "footer")).toContain("Page");
  expect(sources("html", "body")).toContain("Products");
});

it("goes back and forth, and takes quick changes of one thing as one step", () => {
  const add = (text: string, at: number, what?: string) =>
    ({ change: (value: string) => value + text, what, at }) as const;
  let state = startHistory("");
  for (const step of [add("a", 0, "x"), add("b", 100, "x"), add("c", 5000, "x"), add("d", 5001)])
    state = stepHistory(state, step);
  expect(state.value).toBe("abcd");
  const seen = [1, 2, 3, 4].map(() => {
    state = stepHistory(state, "undo");
    return state.value;
  });
  expect(seen).toEqual(["abc", "ab", "", ""]);
  state = stepHistory(state, "redo");
  expect(state.value).toBe("ab");
  state = stepHistory(state, add("z", 9000));
  expect([state.value, stepHistory(state, "redo").value]).toEqual(["abz", "abz"]);
});

it("keeps the cells that still fit when a table changes its size", () => {
  expect(
    resizeTable(
      [
        ["a", "b"],
        ["c", "d"],
      ],
      3,
      1,
    ),
  ).toEqual([["a"], ["c"], [""]]);
  expect(resizeTable([["a"]], 1, 2)).toEqual([["a", ""]]);
});

it("reads the name the server gave a file", () => {
  expect(fileNameOf(`attachment; filename="a.pdf"; filename*=UTF-8''Teklif%20%C5%9E.pdf`)).toBe(
    "Teklif Ş.pdf",
  );
  expect(fileNameOf('attachment; filename="a.pdf"')).toBe("a.pdf");
  expect(fileNameOf(null)).toBe("document.pdf");
});
