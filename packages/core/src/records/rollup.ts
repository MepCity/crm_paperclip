import { PERSON_NAME } from "../format";
import { formulasOf, hiddenWithFormulas } from "./calculated";
import type {
  Criteria,
  FieldDataType,
  FieldDefinition,
  FieldValue,
  ModuleApiName,
} from "./contract";
import { lookupTargetModules } from "./contract";
import { criteriaRows } from "./criteria-pattern";
import { EXCHANGE_RATE_FIELD, homeAmount } from "./currencies";
import { AmountSum, Decimal } from "./decimal";
import { subformColumns } from "./subform";
import { systemCalculations } from "./system-calculations";

/** `latest` is the last of all days, `recent` the last one gone by, `upcoming` the next to come. */
export const ROLLUP_FUNCTIONS = [
  "count",
  "sum",
  "average",
  "maximum",
  "minimum",
  "earliest",
  "latest",
  "recent",
  "upcoming",
] as const;
export type RollupFunction = (typeof ROLLUP_FUNCTIONS)[number];

/**
 * What a rollup summary is worked out from: the records of another module that name this one, or
 * the rows of one of its own subforms.
 */
export interface RollupFormat {
  module: ModuleApiName;
  /** The lookup of that module that names the record; the subform when `subform` is set. */
  field: string;
  function: RollupFunction;
  /** The field summed up; none for `count`. */
  aggregate?: string;
  /** Only records that fit count, by API name. */
  criteria?: Criteria;
  /** Sums up the rows of the subform `field` of the record itself. */
  subform?: true;
}

/** The fields a rollup can read, out of the fields of the module it names. */
export const rollupSource = (
  rollup: Pick<RollupFormat, "field" | "subform">,
  fields: readonly FieldDefinition[],
): readonly FieldDefinition[] =>
  rollup.subform
    ? subformColumns(fields.find((field) => field.apiName === rollup.field) ?? {})
    : fields;

export const MAX_ROLLUPS = 10;
export const MAX_ROLLUP_CRITERIA = 10;
/** The reference offers no rollups in activities. */
export const NO_ROLLUP_MODULES: ReadonlySet<string> = new Set(["Tasks", "Calls", "Events"]);
/** Parts of other records and files; they are no list of their own. */
const NO_ROLLUP_CHILDREN: ReadonlySet<string> = new Set([
  "Notes",
  "Attachments",
  "Contact_Roles",
  "Campaign_Members",
  "DealHistory",
  "Project_Templates",
]);
export const canRollUp = (module: string): boolean => !NO_ROLLUP_CHILDREN.has(module);

const NUMBERS: ReadonlySet<string> = new Set(["integer", "double", "currency"]);
const DAYS: ReadonlySet<string> = new Set(["date", "datetime"]);
const OF_NUMBERS: ReadonlySet<string> = new Set(["sum", "average", "maximum", "minimum"]);

/** Whether the function can sum this field up. */
export const rollupTakes = (name: RollupFunction, { dataType }: { dataType: FieldDataType }) =>
  name !== "count" && (OF_NUMBERS.has(name) ? NUMBERS : DAYS).has(dataType);

/** The data type of the result; null when the function cannot take the field. */
export function rollupType(
  name: RollupFunction,
  aggregate: Pick<FieldDefinition, "dataType"> | undefined,
): "integer" | "double" | "currency" | "date" | "datetime" | null {
  if (name === "count") return aggregate ? null : "integer";
  if (!aggregate || !rollupTakes(name, aggregate)) return null;
  const { dataType } = aggregate;
  if (dataType === "date" || dataType === "datetime" || dataType === "currency") return dataType;
  return "double";
}

/** The fields of the other module a rollup reads. */
export const rollupFields = ({
  field,
  aggregate,
  criteria,
  subform,
}: RollupFormat): readonly string[] => [
  ...(subform ? [] : [field]),
  ...(aggregate ? [aggregate] : []),
  ...(criteria ? criteriaRows(criteria).map((row) => row.field) : []),
];

/** Rollups of a module and the formulas that use them; no other rollup may build on these. */
export function rollupDependents(
  fields: readonly FieldDefinition[],
  module: string,
): ReadonlySet<string> {
  const rollups = new Set(fields.filter((field) => field.rollup).map((field) => field.apiName));
  return hiddenWithFormulas(rollups, fields, module);
}

/** What the value of a field was made of, beside what its own record holds. */
export interface Dependencies {
  /** By other module: the fields of its records that were read. */
  fields: ReadonlyMap<string, ReadonlySet<string>>;
  /** The modules of which the name of a record was read: the name of a person has parts. */
  names: ReadonlySet<string>;
}
/**
 * Everything the value of a field was made of, through formulas, rollups and links and through as
 * many modules as they reach.
 */
export function dependenciesOf(
  name: string,
  module: string,
  fieldsOf: (module: string) => readonly FieldDefinition[] | undefined,
): Dependencies {
  const read = new Map<string, Set<string>>();
  const names = new Set<string>();
  const seen = new Set<string>();
  const reach = (of: string) => {
    const known = read.get(of) ?? new Set<string>();
    read.set(of, known);
    return known;
  };
  /** `asked` is false for the field itself, which only shows what a link leads to now. */
  const visit = (of: string, apiName: string, away: boolean, asked = true) => {
    const key = JSON.stringify([of, apiName, away, asked]);
    if (seen.has(key)) return;
    seen.add(key);
    if (away) reach(of).add(apiName);
    if (apiName === PERSON_NAME) names.add(of);
    const fields = fieldsOf(of) ?? [];
    const field = fields.find((candidate) => candidate.apiName === apiName);
    if (asked && field?.lookup)
      for (const target of lookupTargetModules(field)) {
        reach(target);
        names.add(target);
      }
    for (const used of systemCalculations(of)[apiName]?.uses ?? []) visit(of, used, away);
    const { rollup, formula } = field ?? {};
    if (rollup) {
      const source = rollup.subform ? of : rollup.module;
      if (!rollup.subform) reach(source);
      for (const used of rollupFields(rollup)) {
        // The link that makes a record count tells nothing that the record itself does not.
        const criterion = !rollup.subform && used !== rollup.field;
        visit(source, used, away || !rollup.subform, rollup.subform || criterion);
      }
    }
    if (formula)
      for (const used of formulasOf(fields, of).find((one) => one.field === field)?.formula.uses ??
        [])
        visit(of, used, away);
  };
  visit(module, name, false, false);
  return { fields: read, names };
}

/**
 * Everything that decides how a calculated field is worked out, as one text: its own definition
 * and those of the fields it uses, here and in other modules. Two values with different texts may
 * have been made of different things.
 */
export function definitionText(
  name: string,
  module: string,
  fieldsOf: (module: string) => readonly FieldDefinition[] | undefined,
): string {
  const parts = new Map<string, unknown>();
  const visit = (of: string, apiName: string) => {
    const key = `${of}.${apiName}`;
    if (parts.has(key)) return;
    const fields = fieldsOf(of) ?? [];
    const field = fields.find((candidate) => candidate.apiName === apiName);
    const { formula, rollup } = field ?? {};
    parts.set(key, [
      field?.dataType ?? null,
      field && "id" in field ? field.id : null,
      formula?.expression ?? null,
      rollup ?? null,
    ]);
    if (rollup)
      for (const used of rollupFields(rollup)) visit(rollup.subform ? of : rollup.module, used);
    if (!formula) return;
    const compiled = formulasOf(fields, of).find(({ field }) => field.apiName === apiName);
    for (const used of [...(compiled?.formula.uses ?? [])].sort()) visit(of, used);
  };
  visit(module, name);
  return JSON.stringify([...parts]);
}

/** Whether the rollup of a module still has everything it reads in the other module. */
export function rollupFits(
  field: Pick<FieldDefinition, "dataType" | "rollup">,
  parent: string,
  children: readonly FieldDefinition[],
): boolean {
  const { rollup } = field;
  if (!rollup || !canRollUp(rollup.module)) return false;
  if (rollup.subform) {
    if (rollup.module !== parent) return false;
    const columns = new Map(
      rollupSource(rollup, children).map((column) => [column.apiName, column]),
    );
    if (!columns.size || rollupFields(rollup).some((name) => !columns.has(name))) return false;
    const summed = rollup.aggregate === undefined ? undefined : columns.get(rollup.aggregate);
    return rollupType(rollup.function, summed) === field.dataType;
  }
  const byName = new Map(children.map((child) => [child.apiName, child]));
  const link = byName.get(rollup.field);
  if (link?.dataType !== "lookup" || !lookupTargetModules(link).includes(parent)) return false;
  // A rollup of a rollup could end in itself.
  const dependents = rollupDependents(children, rollup.module);
  if (rollupFields(rollup).some((name) => !byName.has(name) || dependents.has(name))) return false;
  const aggregate = rollup.aggregate === undefined ? undefined : byName.get(rollup.aggregate);
  return rollupType(rollup.function, aggregate) === field.dataType;
}

type Fields = Readonly<Record<string, FieldValue>>;

/**
 * The value for one record. Amounts of several currencies are added in the home currency and
 * shown in the currency of the record, at the rate the record keeps.
 */
export function rollupValue(
  field: Pick<FieldDefinition, "dataType" | "decimalPlaces" | "rollup">,
  children: readonly Fields[],
  parent: Fields,
  { now, today }: { now: string; today: string },
): FieldValue {
  const { rollup } = field;
  if (!rollup) return null;
  if (rollup.function === "count") return children.length;
  const name = rollup.aggregate ?? "";
  if (DAYS.has(field.dataType)) {
    const border = field.dataType === "date" ? today : now;
    let found: string | null = null;
    for (const child of children) {
      const value = child[name];
      if (typeof value !== "string" || !value) continue;
      if (rollup.function === "recent" && value > border) continue;
      if (rollup.function === "upcoming" && value < border) continue;
      const first = rollup.function === "earliest" || rollup.function === "upcoming";
      if (found === null || (first ? value < found : value > found)) found = value;
    }
    return found;
  }
  // Rows of the record are in its own currency already.
  const money = field.dataType === "currency" && !rollup.subform;
  let count = 0;
  const sum = new AmountSum();
  let least = Number.POSITIVE_INFINITY;
  let most = Number.NEGATIVE_INFINITY;
  for (const child of children) {
    const value = child[name];
    if (typeof value !== "number") continue;
    const amount = money ? homeAmount(child, value) : value;
    count++;
    sum.add(amount);
    least = Math.min(least, amount);
    most = Math.max(most, amount);
  }
  // Nothing adds up to nothing, but it has no average, largest or smallest value.
  if (!count && rollup.function !== "sum") return null;
  const took = rollup.function;
  const result =
    took === "minimum" || took === "maximum"
      ? Decimal.of(took === "minimum" ? least : most)
      : sum.total();
  const rate = parent[EXCHANGE_RATE_FIELD];
  const parts = Decimal.of(took === "average" ? count : 1);
  return result.dividedBy(
    money && typeof rate === "number" && rate > 0 ? parts.times(rate) : parts,
    field.decimalPlaces ?? 2,
  );
}
