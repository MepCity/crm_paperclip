import type { CustomizationField } from "../../customization/types";
import { type AutoNumberFormat, autoNumberReader, autoNumberText } from "../auto-number-format";
import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { sameValue } from "../same-value";
import type { FixtureModuleStore } from "./hooks";
import { indexedRows } from "./versioned-map";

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
  now: Date,
  timeZone: string,
  source?: Readonly<Record<string, string>>,
): void {
  for (const { apiName, autoNumber } of added) {
    if (!autoNumber) continue;
    const next = store.addedAutoNumbers?.[apiName] ?? BigInt(autoNumber.start);
    const imported = source?.[apiName];
    let following = next;
    if (imported && !hasAutoNumber(store, apiName, imported)) {
      fields[apiName] = imported;
      const used = autoNumberReader(autoNumber)(imported);
      if (used !== undefined && used >= next) following = used + 1n;
    } else {
      fields[apiName] = autoNumberText(autoNumber, next, now, timeZone);
      following = next + 1n;
    }
    store.addedAutoNumbers = { ...store.addedAutoNumbers, [apiName]: following };
  }
}

function hasAutoNumber(store: FixtureModuleStore, field: string, text: string): boolean {
  const keysOf = ({ fields }: RecordData) => {
    const value = fields[field];
    return typeof value === "string" ? [value] : [];
  };
  return [store.records, store.deletedRecords].some(
    (rows) => rows && indexedRows(rows, `auto-number:${field}`, keysOf, text).length > 0,
  );
}

const sameText = (a: AutoNumberFormat, b: AutoNumberFormat) =>
  a.prefix === b.prefix && a.suffix === b.suffix;

/**
 * The next number after a field got another format. A new start counts from there on, but a number
 * that a record holds, or held in the same format, is never given again.
 */
function continued(
  store: FixtureModuleStore,
  apiName: string,
  before: AutoNumberFormat,
  after: AutoNumberFormat,
): bigint {
  const start = BigInt(after.start);
  const given = store.addedAutoNumbers?.[apiName];
  let next = given !== undefined && sameText(before, after) && given > start ? given : start;
  const read = autoNumberReader(after);
  for (const rows of [store.records, store.deletedRecords])
    for (const { fields } of rows?.values() ?? []) {
      const used = read(fields[apiName]);
      if (used !== undefined && used >= next) next = used + 1n;
    }
  return next;
}

/**
 * Brings a module's numbers in line with changed definitions. `renumber` names the fields whose
 * records, those in the recycle bin included, are numbered again in the order they were created.
 * Returns the same store when nothing changes; rows are replaced, never edited.
 */
export function withAutoNumberChanges(
  store: FixtureModuleStore,
  before: readonly CustomizationField[],
  after: readonly CustomizationField[],
  renumber: readonly string[],
  timeZone: string,
): FixtureModuleStore {
  const counters: Record<string, bigint> = { ...store.addedAutoNumbers };
  const again: { apiName: string; autoNumber: AutoNumberFormat }[] = [];
  for (const { id, apiName, autoNumber } of after) {
    if (!autoNumber) continue;
    const previous = before.find((field) => field.id === id)?.autoNumber;
    if (renumber.includes(id)) again.push({ apiName, autoNumber });
    else if (previous && !sameValue({ ...previous }, { ...autoNumber }))
      counters[apiName] = continued(store, apiName, previous, autoNumber);
  }
  if (!again.length) {
    const changed = Object.entries(counters).some(
      ([name, next]) => store.addedAutoNumbers?.[name] !== next,
    );
    return changed ? { ...store, addedAutoNumbers: counters } : store;
  }
  const created = (row: RecordData) => String(row.fields.Created_Time ?? "");
  const rows = [...store.records.values(), ...(store.deletedRecords?.values() ?? [])].sort(
    (a, b) =>
      created(a).localeCompare(created(b)) || a.id.length - b.id.length || a.id.localeCompare(b.id),
  );
  const numbered = new Map<string, RecordData>();
  for (const { apiName, autoNumber } of again) counters[apiName] = BigInt(autoNumber.start);
  for (const row of rows) {
    const at = new Date(created(row));
    const day = Number.isNaN(at.getTime()) ? new Date(0) : at;
    const values = again.map(({ apiName, autoNumber }) => {
      const next = counters[apiName] ?? 0n;
      counters[apiName] = next + 1n;
      return [apiName, autoNumberText(autoNumber, next, day, timeZone)] as const;
    });
    numbered.set(row.id, { ...row, fields: { ...row.fields, ...Object.fromEntries(values) } });
  }
  const replaced = (source: ReadonlyMap<string, RecordData>) =>
    new Map([...source].map(([id, row]) => [id, numbered.get(row.id) ?? row]));
  return {
    ...store,
    addedAutoNumbers: counters,
    records: replaced(store.records),
    ...(store.deletedRecords ? { deletedRecords: replaced(store.deletedRecords) } : {}),
  };
}
