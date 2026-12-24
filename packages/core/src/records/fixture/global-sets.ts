import {
  COUNTRY_SET,
  type GlobalSet,
  type GlobalSets,
  INDUSTRY_SET,
  SOURCE_SET,
  STATE_SET,
  withoutNone,
} from "../../customization/global-sets";
import { immutable } from "../../customization/resolver";
import type { FieldDefinition, FieldValue, PicklistOption } from "../contract";
import { countryOptions, stateOptions } from "./contacts/address-picklists";
import type { FixtureModuleStore } from "./hooks";
import { leadsPicklists } from "./picklists";

const ready = (
  id: string,
  name: string,
  options: readonly PicklistOption[] | undefined,
): [string, GlobalSet] => [
  id,
  immutable({
    ...{ id, name, description: "", values: withoutNone(options), unused: [] },
    ...{ alphabetical: false, colors: false, revision: 0 },
  }),
];
/** What a set starts from while the organization has not changed it. */
const READY: GlobalSets = new Map([
  ready(SOURCE_SET, "Source", leadsPicklists.Lead_Source),
  ready(INDUSTRY_SET, "Industry", leadsPicklists.Industry),
  ready(COUNTRY_SET, "Countries and States List", countryOptions),
  ready(STATE_SET, "Countries and States List", stateOptions),
]);

const merged = new WeakMap<GlobalSets, GlobalSets>();
/** The stored sets and the ready ones; the same map for the same stored sets. */
export function globalSetsOf(stored: GlobalSets | undefined): GlobalSets {
  if (!stored?.size) return READY;
  let sets = merged.get(stored);
  if (!sets) {
    sets = new Map([...READY, ...stored]);
    merged.set(stored, sets);
  }
  return sets;
}

const COUNTRY = /^((Billing|Shipping|Mailing|Other)_)?Country$/;
const STATE = /^((Billing|Shipping|Mailing|Other)_)?State$/;
/** The built-in address fields share the countries and the states. */
export function builtInSet({
  apiName,
  picklist,
}: Pick<FieldDefinition, "apiName" | "picklist">): string | undefined {
  if (COUNTRY.test(apiName) && picklist?.length === countryOptions.length) return COUNTRY_SET;
  if (STATE.test(apiName) && picklist?.length === stateOptions.length) return STATE_SET;
  return undefined;
}

/**
 * The records with another option in the place of a removed one, those of the recycle bin
 * included. Like a changed probability of a stage, it is no edit: the time and the history of
 * the records stay as they are and nothing is started by it.
 */
export function withReplacedValues(
  store: FixtureModuleStore,
  fields: readonly { apiName: string; values: Readonly<Record<string, string>> }[],
): FixtureModuleStore {
  if (!fields.length) return store;
  const replace = (value: FieldValue, values: Readonly<Record<string, string>>): FieldValue => {
    const next = (item: unknown) =>
      typeof item === "string" && Object.hasOwn(values, item) ? values[item] : item;
    if (!Array.isArray(value)) return next(value) as FieldValue;
    return value.some((item) => next(item) !== item)
      ? ([...new Set(value.map(next))] as FieldValue)
      : value;
  };
  let touched = false;
  const mapped = <Rows extends ReadonlyMap<string, FixtureRow>>(rows: Rows) =>
    new Map(
      [...rows].map(([id, row]) => {
        const changed = fields.flatMap(({ apiName, values }) => {
          const value = row.fields[apiName];
          if (value === undefined || value === null) return [];
          const next = replace(value, values);
          return next === value ? [] : [[apiName, next] as const];
        });
        if (!changed.length) return [id, row] as const;
        touched = true;
        return [id, { ...row, fields: { ...row.fields, ...Object.fromEntries(changed) } }] as const;
      }),
    );
  const next = {
    ...store,
    records: mapped(store.records),
    ...(store.deletedRecords ? { deletedRecords: mapped(store.deletedRecords) } : {}),
  };
  return touched ? next : store;
}
type FixtureRow =
  FixtureModuleStore["records"] extends ReadonlyMap<string, infer Row> ? Row : never;
