import {
  formatPersonName,
  NAME_PART_FIELDS,
  type NameParts,
  type NameSort,
  PERSON_NAME,
  type PersonalFormat,
  partsWithout,
  personNameSortKey,
} from "../../format";
import type { FieldValue, RecordData } from "../contract";
import { hasModule, moduleBundleOf } from "./made/store";
import type { FixtureStore } from "./store";

const NAME = PERSON_NAME;
const PARTS: readonly string[] = Object.values(NAME_PART_FIELDS);

/** The parts of the names in a module that a reader may not see; none where names have no parts. */
export type HiddenParts = (module: string) => readonly string[];
export const hiddenNameParts = (
  displayNameField: string,
  hidden: ReadonlySet<string> | undefined,
): readonly string[] =>
  displayNameField === NAME && hidden?.size ? PARTS.filter((name) => hidden.has(name)) : [];

/** The record with a name made of the parts that its reader may see. */
export const withLegibleName = (record: RecordData, hidden: readonly string[]): RecordData =>
  hidden.length && typeof record.fields[NAME] === "string"
    ? {
        ...record,
        fields: { ...record.fields, [NAME]: formatPersonName(partsWithout(record.fields, hidden)) },
      }
    : record;

/** The parts of a person's name and the name they are shown with; undefined for other records. */
function partsOf(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  id: string,
  hiddenParts: HiddenParts,
): { parts: NameParts; shown: string } | undefined {
  if (
    !hasModule(state.made, module) ||
    moduleBundleOf(state.made, module).displayNameField !== NAME
  )
    return undefined;
  const fields = state.modules.get(module)?.records.get(id)?.fields;
  if (typeof fields?.[NAME] !== "string" || !fields.Last_Name) return undefined;
  const hidden = hiddenParts(module);
  const parts = partsWithout(fields, hidden);
  return { parts, shown: hidden.length ? formatPersonName(parts) : fields[NAME] };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The record with other names for itself and for the records it links to. */
export function withNames(
  module: string,
  record: RecordData,
  shown: (module: string, id: string, name: unknown) => unknown,
): RecordData {
  const named = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(named);
    if (!isObject(value)) return value;
    if (typeof value.module === "string" && typeof value.id === "string")
      return { ...value, name: shown(value.module, value.id, value.name) };
    return value;
  };
  const fields = Object.fromEntries(
    Object.entries(record.fields).map(([key, value]) => {
      if (key === NAME) return [key, shown(module, record.id, value)];
      if (!Array.isArray(value)) return [key, named(value)];
      // The rows of a subform hold their own links.
      return [
        key,
        value.map((item: unknown) =>
          isObject(item) && !("module" in item)
            ? Object.fromEntries(Object.entries(item).map(([cell, of]) => [cell, named(of)]))
            : named(item),
        ),
      ];
    }),
  ) as Record<string, FieldValue>;
  return { ...record, fields };
}

/**
 * A record as its reader wants the names of people: its own, and those of the people it links to.
 * A masked name is left alone, and nothing here is ever stored.
 */
export function withPersonNames(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  record: RecordData,
  format: PersonalFormat | undefined,
  hiddenParts: HiddenParts,
): RecordData {
  const order = format?.nameOrder;
  if (!order) return record;
  return withNames(module, record, (of, id, name) => {
    const person = partsOf(state, of, id, hiddenParts);
    return person && person.shown === name ? formatPersonName(person.parts, order) : name;
  });
}

/** Sorts names by the first or the last name, whatever order they are shown in. */
export function personSortKey(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  sort: NameSort | null | undefined,
  hiddenParts: HiddenParts,
): (field: string, record: RecordData) => string | undefined {
  return (field, record) => {
    const value = record.fields[field];
    const [of, id, name] =
      field === NAME
        ? [module, record.id, value]
        : isObject(value) && typeof value.module === "string"
          ? [value.module, String(value.id), value.name]
          : [];
    if (!of || !id) return undefined;
    const person = partsOf(state, of, id, hiddenParts);
    return person && person.shown === name ? personNameSortKey(person.parts, sort) : undefined;
  };
}
