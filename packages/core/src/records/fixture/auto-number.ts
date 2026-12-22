import type { FieldDefinition, FieldValue } from "../contract";
import type { FixtureModuleStore } from "./hooks";

/** Interim export fallback: independent, unprefixed decimal sequences per module. */
export function seedAutoNumbers(store: FixtureModuleStore, field: string): void {
  const rows = [...store.records.values()].sort(
    (a, b) =>
      String(a.fields.Created_Time ?? "").localeCompare(String(b.fields.Created_Time ?? "")) ||
      a.id.localeCompare(b.id),
  );
  store.nextAutoNumber = 1n;
  for (const row of rows) assignAutoNumber(store, field, row.fields);
}

/** Call only inside the record transaction so a failed publication consumes nothing. */
export function assignAutoNumber(
  store: FixtureModuleStore,
  field: string,
  fields: Record<string, FieldValue>,
): void {
  fields[field] = String(store.nextAutoNumber ?? 1n);
  store.nextAutoNumber = (store.nextAutoNumber ?? 1n) + 1n;
}

/** Numbers of the fields an organization added, each with its own format and sequence. */
export function assignAddedAutoNumbers(
  store: FixtureModuleStore,
  added: readonly FieldDefinition[],
  fields: Record<string, FieldValue>,
): void {
  for (const { apiName, autoNumber } of added) {
    if (!autoNumber) continue;
    const next = store.addedAutoNumbers?.[apiName] ?? BigInt(autoNumber.start);
    fields[apiName] = `${autoNumber.prefix}${next}${autoNumber.suffix}`;
    store.addedAutoNumbers = { ...store.addedAutoNumbers, [apiName]: next + 1n };
  }
}
