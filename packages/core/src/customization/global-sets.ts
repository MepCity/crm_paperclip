import type { FieldDefinition, PicklistOption } from "../records/contract";
import { NO_CHOICE } from "../records/field-dependencies";
import { sameText } from "../text";

/** A list of values that pick lists of several modules share. */
export interface GlobalSet {
  /** The API name: fixed once given, unique in the organization. */
  id: string;
  name: string;
  description: string;
  values: readonly PicklistOption[];
  /** Values taken out of use; one that comes back keeps the value the records hold. */
  unused: readonly PicklistOption[];
  /** In the order of the names, not the one the values were entered in. */
  alphabetical: boolean;
  /** Whether the colours of the values are shown. */
  colors: boolean;
  /** Counts the changes; 0 for a ready set nobody changed. */
  revision: number;
  /** Absent for a ready set nobody changed. */
  createdBy?: string;
  createdTime?: string;
  modifiedBy?: string;
  modifiedTime?: string;
}
export type GlobalSets = ReadonlyMap<string, GlobalSet>;

/** The sets every organization has from the start. */
export const SOURCE_SET = "Source__s";
export const INDUSTRY_SET = "Industry__s";
export const COUNTRY_SET = "Country__s";
export const STATE_SET = "States__s";
export const READY_SETS: ReadonlySet<string> = new Set([
  SOURCE_SET,
  INDUSTRY_SET,
  COUNTRY_SET,
  STATE_SET,
]);

export const MAX_GLOBAL_SETS = 50;
export const MAX_SET_VALUES = 1000;
export const MAX_UNUSED_VALUES = 500;
export const MAX_SET_FIELDS = 30;
export const MAX_SET_NAME = 100;
/** The shipped list of states is longer than what an organization can type. */
export const MAX_STATE_VALUES = 5000;
export const valueLimit = (id: string | undefined) =>
  id === STATE_SET ? MAX_STATE_VALUES : MAX_SET_VALUES;

const collators = new Map<string, Intl.Collator>();
/** The options by name, "no value" first. */
export function byName<Option extends PicklistOption>(
  options: readonly Option[],
  language = "tr",
): Option[] {
  const collator = collators.get(language) ?? new Intl.Collator(language, { numeric: true });
  collators.set(language, collator);
  return [...options].sort(
    (a, b) =>
      Number(b.storedValue === NO_CHOICE) - Number(a.storedValue === NO_CHOICE) ||
      collator.compare(a.displayValue, b.displayValue),
  );
}

const offered = new WeakMap<GlobalSet, readonly PicklistOption[]>();
/** What a field on the set offers, in its order. */
export function setOptions(set: GlobalSet): readonly PicklistOption[] {
  let options = offered.get(set);
  if (!options) {
    const shown = set.values.map(({ displayValue, storedValue, color }) => ({
      displayValue,
      storedValue,
      ...(set.colors && color ? { color } : {}),
    }));
    options = set.alphabetical ? byName(shown) : shown;
    offered.set(set, options);
  }
  return options;
}

/** Fields whose values the product itself reads, or that have a settings page of their own. */
const OWN_VALUES: ReadonlySet<string> = new Set([
  "Lead_Status",
  "Stage",
  "Pipeline",
  "Currency",
  "Tax",
  "Header_Tax",
  "Tag",
  "Territories",
]);

/** Whether the field can take its values from a set. */
export const canUseSet = (
  field: Pick<FieldDefinition, "apiName" | "dataType" | "formula" | "rollup">,
): boolean =>
  (field.dataType === "picklist" || field.dataType === "multiselectpicklist") &&
  !field.formula &&
  !field.rollup &&
  !OWN_VALUES.has(field.apiName);

/** "No value" is the field's own business; a set never holds it. */
export const withoutNone = <Option extends PicklistOption>(options: readonly Option[] = []) =>
  options.filter(({ storedValue }) => storedValue !== NO_CHOICE);
export const noneOf = (options: readonly PicklistOption[] = []) =>
  options.filter(({ storedValue }) => storedValue === NO_CHOICE);

/** What becomes of an option of a field that joins a set. */
export interface JoinedValue {
  option: PicklistOption;
  /** The option of the set that takes its place; absent while nobody has chosen one. */
  to?: string;
}
/**
 * The options of a field that do not go on as they are when it joins the set. One with the name
 * of an option of the set becomes that one by itself.
 */
export function joinedValues(
  own: readonly PicklistOption[] | undefined,
  set: GlobalSet,
  chosen: Readonly<Record<string, string>> = {},
): JoinedValue[] {
  const stored = new Set(set.values.map(({ storedValue }) => storedValue));
  return withoutNone(own).flatMap((option): JoinedValue[] => {
    const named =
      set.values.find(({ displayValue }) => displayValue === option.displayValue) ??
      set.values.find(({ displayValue }) => sameText(displayValue, option.displayValue));
    const to =
      named?.storedValue ??
      (stored.has(option.storedValue) ? option.storedValue : chosen[option.storedValue]);
    if (to === option.storedValue) return [];
    return [to === undefined ? { option } : { option, to }];
  });
}

/** A default value with the replaced options in it exchanged. */
export function replacedDefault(
  value: FieldDefinition["defaultValue"],
  replaced: Readonly<Record<string, string>>,
): NonNullable<FieldDefinition["defaultValue"]> | null {
  const next = (item: string) =>
    Object.hasOwn(replaced, item) ? (replaced[item] as string) : item;
  if (typeof value === "string") return next(value);
  return Array.isArray(value)
    ? [...new Set(value.map((item) => next(String(item))))]
    : (value ?? null);
}
