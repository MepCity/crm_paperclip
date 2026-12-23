import type { FieldDefinition, RecordData, RecordInput } from "../contract";
import { currentRows } from "./subforms";
import { validateInput } from "./validation";

const relaxed = new WeakMap<readonly FieldDefinition[], readonly FieldDefinition[]>();
const withoutDemands = (field: FieldDefinition): FieldDefinition => ({
  ...field,
  readOnly: false,
  required: false,
  ...(field.subform
    ? {
        subform: {
          ...field.subform,
          columns: field.subform.columns.map(({ required: _asked, ...column }) => column),
        },
      }
    : {}),
});

/** Validate stored values without treating server-managed values as caller writes. */
export function validateSchemaRecord(
  definitions: readonly FieldDefinition[],
  record: RecordData,
): void {
  const fields = relaxed.get(definitions) ?? definitions.map(withoutDemands);
  relaxed.set(definitions, fields);
  // Cells of columns that are gone stay in the stored rows.
  const stored = currentRows(fields, record.fields, () => true);
  const input: RecordInput = Object.fromEntries(
    fields.map((field) => [field.apiName, stored[field.apiName] ?? null]),
  );
  // Tag has its own service; the generic validator always prohibits direct tag writes.
  validateInput(
    inputWithoutTag(input),
    false,
    fields.filter((f) => f.apiName !== "Tag"),
    new Set(),
  );
}
function inputWithoutTag(input: RecordInput): RecordInput {
  return Object.fromEntries(Object.entries(input).filter(([name]) => name !== "Tag"));
}
