import { ConflictError } from "../../errors";
import { foldCase } from "../../text";
import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { indexedRows } from "./versioned-map";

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
        throw new ConflictError(`${field.label} is already in use.`);
      seen.set(key, record.id);
    }
  }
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
    const { apiName, dataType } = field;
    const written = [...overrides].map(([id, values]) => ({
      id,
      fields: { ...records.get(id)?.fields, ...values },
    }));
    const keysOf = (record: RecordData) => {
      const key = uniqueComparableKey(field, record.fields[apiName] ?? null);
      return key === null ? [] : [key];
    };
    const met = written.flatMap((record) =>
      keysOf(record).flatMap((key) =>
        indexedRows(records, `unique ${apiName} ${dataType}`, keysOf, key),
      ),
    );
    assertUniqueFieldValues(
      [field],
      [...written, ...met.filter((record) => !overrides.has(record.id))],
    );
  }
}
