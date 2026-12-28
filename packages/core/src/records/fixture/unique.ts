import { ConflictError, errorText } from "../../errors";
import { foldCase } from "../../text";
import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { indexedRowsOf, prepareIndex } from "./versioned-map";

const uniqueComparableKey = (field: FieldDefinition, value: FieldValue): string | null => {
  if (value == null) return null;
  if (typeof value === "string") {
    return field.dataType === "email" ? foldCase(value) : value;
  }
  if (typeof value === "object" && "id" in value && typeof value.id === "string") return value.id;
  return String(value);
};

/** Rejects duplicate values for metadata `unique` fields within one module store. */
export function assertUniqueFieldValues(
  fields: readonly FieldDefinition[],
  records: Iterable<RecordData>,
): void {
  const uniqueFields = fields.filter((field) => field.unique);
  if (!uniqueFields.length) return;
  const list = [...records];
  for (const field of uniqueFields) {
    const seen = new Map<string, string>();
    for (const record of list) {
      const value = record.fields[field.apiName] ?? null;
      const key = uniqueComparableKey(field, value);
      if (key === null) continue;
      const existing = seen.get(key);
      if (existing && existing !== record.id)
        throw new ConflictError(
          errorText("uniqueValue", `${field.label} is already in use.`),
          field.apiName,
        );
      seen.set(key, record.id);
    }
  }
}

const uniqueIndex = ({ apiName, dataType }: FieldDefinition) => `unique ${apiName} ${dataType}`;
const uniqueKeys =
  (field: FieldDefinition) =>
  ({ fields }: RecordData): string[] => {
    const key = uniqueComparableKey(field, fields[field.apiName] ?? null);
    return key === null ? [] : [key];
  };
/** Makes the indexes that `assertUniqueOverrides` asks before a write needs them. */
export async function prepareUnique(
  fields: readonly FieldDefinition[],
  records: ReadonlyMap<string, RecordData>,
  pause: () => Promise<void> | undefined,
): Promise<void> {
  for (const field of fields)
    if (field.unique) await prepareIndex(records, uniqueIndex(field), uniqueKeys(field), pause);
}

/** The same for a write of the rows in `overrides`; looks up only the rows they meet. */
export function assertUniqueOverrides(
  fields: readonly FieldDefinition[],
  records: Map<string, RecordData>,
  overrides: ReadonlyMap<string, Record<string, FieldValue>>,
): void {
  const uniqueFields = fields.filter((field) => field.unique);
  if (!uniqueFields.length) return;
  for (const field of uniqueFields) {
    const written = [...overrides].map(([id, values]) => ({
      id,
      fields: { ...records.get(id)?.fields, ...values },
    }));
    const keysOf = uniqueKeys(field);
    const keys = new Set(written.flatMap(keysOf));
    const met = indexedRowsOf(records, uniqueIndex(field), keysOf, keys);
    assertUniqueFieldValues(
      [field],
      [...written, ...met.filter((record) => !overrides.has(record.id))],
    );
  }
}
