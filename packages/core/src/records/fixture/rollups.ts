import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { isJsonObject } from "../json";
import { linkedRefs } from "../multi-lookup";

/** How many times one write may look through all rows of another module. */
export const MAX_STAGED_SCANS = 100;

const rollups = new WeakMap<readonly FieldDefinition[], readonly FieldDefinition[]>();
export function rollupsOf(fields: readonly FieldDefinition[]): readonly FieldDefinition[] {
  const known = rollups.get(fields) ?? fields.filter((field) => field.rollup);
  rollups.set(fields, known);
  return known;
}

const names = new WeakMap<readonly FieldDefinition[], ReadonlyMap<string, FieldDefinition>>();
export function fieldsByName(
  fields: readonly FieldDefinition[],
): ReadonlyMap<string, FieldDefinition> {
  const known = names.get(fields) ?? new Map(fields.map((field) => [field.apiName, field]));
  names.set(fields, known);
  return known;
}

export const pointsAt = (value: FieldValue | undefined, module: string, id: string): boolean =>
  Array.isArray(value)
    ? linkedRefs(value).some((ref) => ref.module === module && ref.id === id)
    : isJsonObject(value) && value.module === module && value.id === id;

type Rows = ReadonlyMap<string, RecordData>;
const NONE: ReadonlyMap<string, readonly RecordData[]> = new Map();
/** A write replaces the map of the rows it changes, so an index stays right as long as it lives. */
const indexes = new WeakMap<Rows, Map<string, ReadonlyMap<string, readonly RecordData[]>>>();

/** The stored rows by the id of the record of `parent` that they name in `field`. */
export function rowsByParent(
  rows: Rows,
  field: string,
  parent: string,
): ReadonlyMap<string, readonly RecordData[]> {
  if (!rows.size) return NONE;
  const key = `${field} ${parent}`;
  const known = indexes.get(rows) ?? new Map<string, ReadonlyMap<string, readonly RecordData[]>>();
  indexes.set(rows, known);
  const cached = known.get(key);
  if (cached) return cached;
  const index = new Map<string, RecordData[]>();
  for (const row of rows.values()) {
    const value = row.fields[field];
    for (const ref of Array.isArray(value) ? linkedRefs(value) : [value]) {
      if (typeof ref !== "object" || ref === null || !("id" in ref)) continue;
      if (!("module" in ref) || ref.module !== parent || typeof ref.id !== "string") continue;
      const list = index.get(ref.id);
      if (list) list.push(row);
      else index.set(ref.id, [row]);
    }
  }
  known.set(key, index);
  return index;
}
