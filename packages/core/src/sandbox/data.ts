import { append } from "../append";
import type { FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { lookupTargetModules } from "../records/contract";
import { isCpqModule } from "../records/cpq/model";
import { isFileField } from "../records/files";
import { isPicklistHistoryModule } from "../records/picklist-history";
import { isSubform, subformColumns } from "../records/subform";

/** Rows that only hang on others, and files: a sandbox starts without them. */
export const NOT_COPIED_MODULES: ReadonlySet<string> = new Set([
  "Attachments",
  "Notes",
  "DealHistory",
  "Contact_Roles",
  "Campaign_Members",
]);

export const copiesModuleRows = (module: string) =>
  !NOT_COPIED_MODULES.has(module) && !isPicklistHistoryModule(module);

type Fields = (module: string) => readonly FieldDefinition[];
type Ref = { module: string; id: string };
const isRef = (value: unknown): value is Ref =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Ref).module === "string" &&
  typeof (value as Ref).id === "string";

/** Modules a record of this one cannot exist without; whoever chooses it chooses them too. */
export function mandatoryParents(module: string, fieldsOf: Fields): string[] {
  const parents = new Set<string>();
  const needs = (field: FieldDefinition) => {
    const targets = lookupTargetModules(field);
    if (targets.length === 1 && targets[0] !== module) parents.add(targets[0] as string);
  };
  for (const field of fieldsOf(module)) {
    if (field.required) needs(field);
    // A line without its product says nothing.
    if (isSubform(field))
      for (const column of subformColumns(field)) if (column.required) needs(column);
  }
  if (isCpqModule(module)) parents.add("Products");
  return [...parents].filter((name) => copiesModuleRows(name));
}

export function withParents(modules: Iterable<string>, fieldsOf: Fields): string[] {
  const all = new Set<string>();
  const add = (module: string) => {
    if (all.has(module)) return;
    all.add(module);
    mandatoryParents(module, fieldsOf).forEach(add);
  };
  for (const module of modules) add(module);
  return [...all];
}

export interface RecordSource {
  newest(module: string, limit: number): Promise<RecordData[]>;
  byIds(module: string, ids: readonly string[]): Promise<RecordData[]>;
}

/** Links a value cannot do without: a required field, or the rows of a subform. */
function neededRefs(record: RecordData, fields: readonly FieldDefinition[]): Ref[] {
  return fields.flatMap((field) => {
    const value: unknown = record.fields[field.apiName];
    if (Array.isArray(value) && value.length && !value.some(isRef))
      return value.flatMap((row) => Object.values(row ?? {}).filter(isRef));
    if (!field.required) return [];
    return (Array.isArray(value) ? value : [value]).filter(isRef);
  });
}

/**
 * The newest records of each module and the ones they cannot exist without. Everything else a
 * copied record named is emptied, so no link leads out of the sandbox.
 */
export async function chooseRecords(
  modules: readonly string[],
  limit: number,
  source: RecordSource,
  fieldsOf: Fields,
): Promise<Map<string, RecordData[]>> {
  const chosen = new Map<string, Map<string, RecordData>>();
  const take = (module: string, records: readonly RecordData[]) => {
    const rows = chosen.get(module) ?? new Map<string, RecordData>();
    chosen.set(module, rows);
    const fresh = records.filter(({ id }) => !rows.has(id));
    for (const record of fresh) rows.set(record.id, record);
    return fresh.flatMap((record) => neededRefs(record, fieldsOf(module)));
  };
  let open: Ref[] = [];
  for (const module of modules) append(open, take(module, await source.newest(module, limit)));
  while (open.length) {
    const wanted = new Map<string, Set<string>>();
    for (const { module, id } of open)
      if (copiesModuleRows(module) && !chosen.get(module)?.has(id))
        wanted.set(module, (wanted.get(module) ?? new Set()).add(id));
    open = [];
    for (const [module, ids] of wanted)
      append(open, take(module, await source.byIds(module, [...ids])));
  }
  const here = ({ module, id }: Ref) => chosen.get(module)?.has(id) === true;
  const kept = (value: unknown): unknown => {
    if (isRef(value)) return here(value) ? value : null;
    if (Array.isArray(value)) return value.filter((item) => !isRef(item) || here(item)).map(kept);
    if (
      value !== null &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype
    )
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, kept(item)]));
    return value;
  };
  return new Map(
    [...chosen].map(([module, rows]) => {
      const files = new Set(
        fieldsOf(module)
          .filter((field) => isFileField(field) || field.dataType === "profileimage")
          .map(({ apiName }) => apiName),
      );
      return [
        module,
        [...rows.values()].map(({ id, fields }) => ({
          id,
          fields: Object.fromEntries(
            Object.entries(fields).map(([name, value]) => [
              name,
              files.has(name) ? null : (kept(value) as FieldValue),
            ]),
          ),
        })),
      ];
    }),
  );
}
