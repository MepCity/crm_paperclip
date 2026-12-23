import type { FieldDefinition, FieldValue, ModuleRecordReference } from "./contract";

/** The reference lets a module have no more of these, and only one that points to itself. */
export const MAX_MULTI_LOOKUPS = 2;
/** Records one field of one record can name. */
export const MAX_LINKED_RECORDS = 500;

export const isMultiLookup = (field: Pick<FieldDefinition, "dataType">): boolean =>
  field.dataType === "multiselectlookup";

/** The records a multi-select lookup names; anything else is no reference. */
export function linkedRefs(value: unknown): readonly ModuleRecordReference[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is ModuleRecordReference =>
          typeof item === "object" &&
          item !== null &&
          typeof item.module === "string" &&
          typeof item.id === "string",
      )
    : [];
}

const singles = new WeakMap<FieldDefinition, FieldDefinition>();
/** The same field as if it named one record, so one linked record is compared like a lookup. */
export function singleLookup(field: FieldDefinition): FieldDefinition {
  const known = singles.get(field);
  if (known) return known;
  const { acceptsJsonArray: _list, ...rest } = field;
  const single: FieldDefinition = { ...rest, dataType: "lookup" };
  singles.set(field, single);
  return single;
}

/** Each record once, without its name, which is read from the record itself. */
export function storedLinks(value: unknown): FieldValue {
  const refs = new Map(linkedRefs(value).map(({ module, id }) => [id, { module, id }]));
  return refs.size ? [...refs.values()] : null;
}

/** Address of the related list that a field gives the records it points to. */
export const linkedListName = (module: string, field: string): string => `${module}.${field}`;
export function linkedListOf(name: string): { module: string; field: string } | undefined {
  const [module, field, ...rest] = name.split(".");
  return module && field && !rest.length ? { module, field } : undefined;
}

/** A related list that a multi-select lookup of another module puts on a record page. */
export interface LinkedList {
  module: string;
  field: string;
  label: string;
}
