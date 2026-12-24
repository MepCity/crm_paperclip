import {
  formatPersonName,
  type NameParts,
  type NameSort,
  type PersonalFormat,
  personNameSortKey,
} from "../../format";
import type { FieldValue, RecordData } from "../contract";
import { hasModule, moduleBundleOf } from "./made/store";
import type { FixtureStore } from "./store";

const NAME = "Full_Name";

/** The parts of a person's name and the name stored with them; undefined for other records. */
function partsOf(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  id: string,
): { parts: NameParts; stored: string } | undefined {
  if (
    !hasModule(state.made, module) ||
    moduleBundleOf(state.made, module).displayNameField !== NAME
  )
    return undefined;
  const fields = state.modules.get(module)?.records.get(id)?.fields;
  if (typeof fields?.[NAME] !== "string" || !fields.Last_Name) return undefined;
  return {
    parts: { salutation: fields.Salutation, first: fields.First_Name, last: fields.Last_Name },
    stored: fields[NAME],
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A record as its reader wants the names of people: its own, and those of the people it links to.
 * A masked name is left alone, and nothing here is ever stored.
 */
export function withPersonNames(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  record: RecordData,
  format: PersonalFormat | undefined,
): RecordData {
  const order = format?.nameOrder;
  if (!order) return record;
  const shown = (of: string, id: string, name: unknown): unknown => {
    const person = partsOf(state, of, id);
    return person && person.stored === name ? formatPersonName(person.parts, order) : name;
  };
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

/** Sorts names by the first or the last name, whatever order they are shown in. */
export function personSortKey(
  state: Pick<FixtureStore, "made" | "modules">,
  module: string,
  sort: NameSort | null | undefined,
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
    const person = partsOf(state, of, id);
    return person && person.stored === name ? personNameSortKey(person.parts, sort) : undefined;
  };
}
