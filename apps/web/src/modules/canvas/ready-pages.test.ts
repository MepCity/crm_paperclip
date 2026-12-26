import { parseEditorDefinition } from "@crm/core/canvas/check";
import { type CanvasKind, LIST_STYLES } from "@crm/core/canvas/model";
import type { FieldDefinition } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { contrastProblems } from "./editor/contrast-check";
import { fromFile, toFile } from "./file";
import type { ModuleFacts } from "./module-facts";
import { READY_LISTS, READY_PAGES, readyLayout, readyListOf, readyPage } from "./ready-pages";

const NAMES = ["Full_Name", "Company", "Email", "Phone", "Owner", "Lead_Status", "Annual_Revenue"];
const facts = {
  module: "Leads",
  fields: [...NAMES, "Description"].map((apiName) => ({
    apiName,
    label: apiName,
    dataType: apiName === "Description" ? "textarea" : "text",
  })) as unknown as FieldDefinition[],
  sections: [],
  standard: [{ title: { text: "Lead Information" }, fields: [...NAMES, "Description"] }],
  nameField: "Full_Name",
  cardFields: ["Email", "Phone", "Owner", "Lead_Status"],
  lists: [{ id: "notes", label: "Notes" }],
  actions: [{ id: "edit", label: "Edit" }],
  blocks: ["title", "status", "tags", "timeline"],
} satisfies ModuleFacts;
const place = (kind: CanvasKind, listStyle: ModuleFacts["module"] | null = null) =>
  ({ kind, listStyle, module: "Leads", layoutId: kind === "detail" ? "1" : null }) as never;

describe("ready-made designs", () => {
  it.each([...READY_PAGES, "blank" as const])("%s is a valid page that is easy to read", (id) => {
    const made = readyPage(id, facts);
    expect(() => parseEditorDefinition(made, place("detail"))).not.toThrow();
    expect(contrastProblems(made)).toEqual([]);
  });
  it.each(
    LIST_STYLES.flatMap((style) =>
      [...READY_LISTS, "blank" as const].map((id) => [id, style] as const),
    ),
  )("%s %s is a valid list that is easy to read", (id, style) => {
    const made = readyListOf(id, facts, style);
    expect(() => parseEditorDefinition(made, place("list", style))).not.toThrow();
    expect(contrastProblems(made)).toEqual([]);
  });
  it("starts a form, a template and a print page with a design that can be saved", () => {
    const laidOut = {
      ...facts,
      fields: facts.fields.map((field) => ({
        ...field,
        views: { view: true, create: true, edit: true, quickCreate: true },
      })),
      sections: [{ id: "one", title: { text: "Lead Information" }, fields: [...NAMES] }],
    } as unknown as ModuleFacts;
    for (const kind of ["form", "templates", "print"] as const) {
      const made = readyLayout(kind === "print" ? "print" : "form", laidOut);
      expect(Object.values(made.nodes).some(({ type }) => type === "grid")).toBe(true);
      expect(() => parseEditorDefinition(made, place(kind))).not.toThrow();
    }
  });
});

describe("a design as a file", () => {
  it("comes back as it was, without what its maker may not see", () => {
    const made = readyPage("side", facts);
    const text = toFile(place("detail"), "Side", {
      ...made,
      root: [...made.root, "psealed"],
      nodes: { ...made.nodes, psealed: { id: "psealed", type: "sealed" } },
      rules: [{ id: "rsealed", sealed: true }],
    });
    expect(text).not.toContain("sealed");
    expect(fromFile(text)).toEqual({
      kind: "detail",
      module: "Leads",
      layoutId: null,
      listStyle: null,
      name: "Side",
      definition: JSON.parse(JSON.stringify(made)),
    });
  });
  it.each(["", "{", "null", "[]", '{"format":"other","version":1}', '{"format":"crm-canvas"}'])(
    "refuses %j",
    (text) => expect(fromFile(text)).toBeNull(),
  );
});
