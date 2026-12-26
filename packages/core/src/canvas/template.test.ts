import { expect, it } from "vitest";
import type { FieldDefinition } from "../records/contract";
import { build, field } from "./build";
import {
  applyTemplateStyles,
  mappedForm,
  readStoredTemplateDraft,
  templateDraftSchema,
  templateFieldMapping,
  templateStyleDelta,
} from "./template";

const info = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"] = "text",
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  unique: false,
  readOnly: false,
  massUpdate: false,
  views: { create: true, edit: true, view: true, quickCreate: true },
});
const sheet = build({ gap: 8, maxWidth: null }, [
  field("Code"),
  field("Brand"),
  field("Duplicate"),
  field("Grid"),
  field("Missing"),
]);
const source = [
  info("Code", "Title"),
  info("Brand", "Brand"),
  info("Duplicate", "Shared"),
  info("Grid", "Rows", "subform"),
  info("Missing", "Missing"),
];
const targets = [
  info("Code", "Brand"),
  info("Brand", "Brand", "boolean"),
  info("Brand_Name", "Brand"),
  info("One", "Shared"),
  info("Two", "Shared"),
  info("Grid", "Rows"),
  info("Lines", "Rows", "subform"),
];

it("reads a new association's stored draft while requiring complete mapping saves", () => {
  const draft = readStoredTemplateDraft({});
  expect(draft).toEqual({ fields: {}, styles: {}, hidden: [] });
  expect(templateFieldMapping(sheet, source, targets, draft.fields).p1?.target).toBe("Code");
  expect(templateDraftSchema.safeParse({}).success).toBe(false);
  expect(() => readStoredTemplateDraft({ fields: {} })).toThrow();
});

it("reserves API names before labels, keeps subforms compatible and leaves ambiguous fields N/A", () => {
  const fields = templateFieldMapping(sheet, source, targets, {});
  expect(Object.values(fields).map(({ target }) => target)).toEqual([
    "Code",
    "Brand_Name",
    null,
    "Lines",
    null,
  ]);
  const definition = mappedForm(sheet, { fields, hidden: [], styles: {} });
  expect(definition.root).toEqual(["p1", "p2", "p4"]);
  expect(definition.nodes.p2).toMatchObject({ field: "Brand_Name" });
});

it("exposes deleted mappings as N/A and keeps the old type for remapping a deleted sample field", () => {
  const previous = templateFieldMapping(sheet, source, targets, {});
  const afterDelete = templateFieldMapping(
    sheet,
    source.filter(({ apiName }) => apiName !== "Code"),
    targets.filter(({ apiName }) => apiName !== "Brand_Name"),
    previous,
  );
  expect(afterDelete.p1).toMatchObject({
    target: null,
    sourceMissing: true,
    sourceInfo: { dataType: "text" },
  });
  expect(afterDelete.p2?.target).toBeNull();
  const code = afterDelete.p1;
  if (!code) throw new Error("Missing placement.");
  const remapped = templateFieldMapping(
    sheet,
    [],
    targets,
    { p1: { ...code, target: "One" } },
    previous,
  );
  expect(remapped.p1?.target).toBe("One");
});

it("applies only changed style properties to the current template style", () => {
  const sample = sheet.nodes.p1;
  if (sample?.type !== "field") throw new Error("Missing field.");
  const delta = templateStyleDelta({ color: "#000000", italic: true }, { color: "#ff0000" });
  const changed = applyTemplateStyles(
    { ...sample, style: { color: "#000000", italic: true, padding: [1, 2, 3, 4] } },
    { fields: {}, hidden: [sample.id], styles: { [sample.id]: { style: delta } } },
  );
  expect(changed).toMatchObject({
    hidden: true,
    field: "Code",
    style: { color: "#ff0000", padding: [1, 2, 3, 4] },
  });
  expect(changed.style).not.toHaveProperty("italic");
});
