import type { MessageKey } from "@/i18n/catalogs";

/** Observed operators; unobserved controls are deliberately absent. */
export type FilterValueControl =
  | "text"
  | "number"
  | "range"
  | "choices"
  | "users"
  | "role_search"
  | "state"
  | "days"
  | "date"
  | "date_range"
  | "connected_to"
  | "address_nearby"
  | "tag"
  | "none";

export type FilterOperatorId =
  | "equal"
  | "not_equal"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "is_empty"
  | "is_not_empty"
  | "less_than"
  | "less_equal"
  | "greater_than"
  | "greater_equal"
  | "between"
  | "not_between"
  | "age_in"
  | "due_in"
  | "previous"
  | "next"
  | "on"
  | "before"
  | "after"
  | "today"
  | "tomorrow"
  | "till_yesterday"
  | "starting_tomorrow"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "previous_week"
  | "previous_month"
  | "this_year"
  | "current_fy"
  | "current_fq"
  | "previous_year"
  | "previous_fy"
  | "previous_fq"
  | "next_year"
  | "next_fy"
  | "next_fq"
  | "belongs_to_role"
  | "not_belongs_to_role"
  | "belongs_to_group"
  | "is_nearby";

/** Operators with observed editors that are not yet mapped to port criteria (MEP-222 / Platform contract). */
export const operatorsWithoutCriteriaSupport = new Set<FilterOperatorId>([
  "belongs_to_role",
  "not_belongs_to_role",
  "belongs_to_group",
  "is_nearby",
]);

export interface FilterOperator {
  id: FilterOperatorId;
  /** Display text; translate with the UI translator. */
  labelKey: MessageKey;
  control: FilterValueControl;
}
export interface FilterOperatorDefinition {
  operators: readonly FilterOperator[];
  defaultOperator: FilterOperatorId;
}
const empty: readonly FilterOperator[] = [
  { id: "is_empty", labelKey: "recordUi.filterOperators.isEmpty", control: "none" },
  { id: "is_not_empty", labelKey: "recordUi.filterOperators.isNotEmpty", control: "none" },
];
const text: readonly FilterOperator[] = [
  { id: "equal", labelKey: "recordUi.filterOperators.is", control: "text" },
  { id: "not_equal", labelKey: "recordUi.filterOperators.isnt", control: "text" },
  { id: "contains", labelKey: "recordUi.filterOperators.contains", control: "text" },
  { id: "not_contains", labelKey: "recordUi.filterOperators.notContains", control: "text" },
  { id: "starts_with", labelKey: "recordUi.filterOperators.startsWith", control: "text" },
  { id: "ends_with", labelKey: "recordUi.filterOperators.endsWith", control: "text" },
  ...empty,
];
function choices(control: "choices" | "users"): readonly FilterOperator[] {
  return [
    { id: "equal", labelKey: "recordUi.filterOperators.is", control },
    { id: "not_equal", labelKey: "recordUi.filterOperators.isNot", control },
    ...empty,
  ];
}
/**
 * list-views.md › `datetime` operators, observed. A `date` field takes the same set: the port
 * contract evaluates both at day precision with the same relative tokens
 * (`packages/core/src/records/README.md` › Calendar dates and record references).
 */
const calendarOperators: readonly FilterOperator[] = [
  { id: "age_in", labelKey: "recordUi.filterOperators.ageIn", control: "days" },
  { id: "due_in", labelKey: "recordUi.filterOperators.dueIn", control: "days" },
  { id: "previous", labelKey: "recordUi.filterOperators.previous", control: "days" },
  { id: "next", labelKey: "recordUi.filterOperators.next", control: "days" },
  { id: "on", labelKey: "recordUi.filterOperators.on", control: "date" },
  { id: "before", labelKey: "recordUi.filterOperators.before", control: "date" },
  { id: "not_between", labelKey: "recordUi.filterOperators.notBetween", control: "date_range" },
  { id: "after", labelKey: "recordUi.filterOperators.after", control: "date" },
  { id: "between", labelKey: "recordUi.filterOperators.between", control: "date_range" },
  { id: "today", labelKey: "recordUi.filterOperators.today", control: "none" },
  { id: "tomorrow", labelKey: "recordUi.filterOperators.tomorrow", control: "none" },
  { id: "till_yesterday", labelKey: "recordUi.filterOperators.tillYesterday", control: "none" },
  {
    id: "starting_tomorrow",
    labelKey: "recordUi.filterOperators.startingTomorrow",
    control: "none",
  },
  { id: "yesterday", labelKey: "recordUi.filterOperators.yesterday", control: "none" },
  { id: "this_week", labelKey: "recordUi.filterOperators.thisWeek", control: "none" },
  { id: "this_month", labelKey: "recordUi.filterOperators.thisMonth", control: "none" },
  { id: "previous_week", labelKey: "recordUi.filterOperators.previousWeek", control: "none" },
  { id: "previous_month", labelKey: "recordUi.filterOperators.previousMonth", control: "none" },
  { id: "this_year", labelKey: "recordUi.filterOperators.thisYear", control: "none" },
  { id: "current_fy", labelKey: "recordUi.filterOperators.currentFy", control: "none" },
  { id: "current_fq", labelKey: "recordUi.filterOperators.currentFq", control: "none" },
  { id: "previous_year", labelKey: "recordUi.filterOperators.previousYear", control: "none" },
  { id: "previous_fy", labelKey: "recordUi.filterOperators.previousFy", control: "none" },
  { id: "previous_fq", labelKey: "recordUi.filterOperators.previousFq", control: "none" },
  { id: "next_year", labelKey: "recordUi.filterOperators.nextYear", control: "none" },
  { id: "next_fy", labelKey: "recordUi.filterOperators.nextFy", control: "none" },
  { id: "next_fq", labelKey: "recordUi.filterOperators.nextFq", control: "none" },
  ...empty,
];
const catalog = {
  text: { operators: text, defaultOperator: "contains" },
  email: { operators: text, defaultOperator: "equal" },
  phone: { operators: text, defaultOperator: "equal" },
  website: { operators: text, defaultOperator: "contains" },
  lookup: { operators: text, defaultOperator: "contains" },
  picklist: { operators: choices("choices"), defaultOperator: "equal" },
  currency: {
    operators: [
      { id: "equal", labelKey: "recordUi.filterOperators.eq", control: "number" },
      { id: "not_equal", labelKey: "recordUi.filterOperators.ne", control: "number" },
      { id: "less_than", labelKey: "recordUi.filterOperators.lt", control: "number" },
      { id: "less_equal", labelKey: "recordUi.filterOperators.le", control: "number" },
      { id: "greater_than", labelKey: "recordUi.filterOperators.gt", control: "number" },
      { id: "greater_equal", labelKey: "recordUi.filterOperators.ge", control: "number" },
      { id: "between", labelKey: "recordUi.filterOperators.between", control: "range" },
      { id: "not_between", labelKey: "recordUi.filterOperators.notBetween", control: "range" },
      ...empty,
    ],
    defaultOperator: "equal",
  },
  boolean: {
    operators: [{ id: "equal", labelKey: "recordUi.filterOperators.is", control: "state" }],
    defaultOperator: "equal",
  },
  ownerlookup: {
    operators: [
      { id: "equal", labelKey: "recordUi.filterOperators.is", control: "users" },
      { id: "not_equal", labelKey: "recordUi.filterOperators.isNot", control: "users" },
      ...empty,
      {
        id: "belongs_to_role",
        labelKey: "recordUi.filterOperators.belongsToRole",
        control: "role_search",
      },
      {
        id: "not_belongs_to_role",
        labelKey: "recordUi.filterOperators.notBelongsToRole",
        control: "role_search",
      },
      {
        id: "belongs_to_group",
        labelKey: "recordUi.filterOperators.belongsToGroup",
        control: "role_search",
      },
    ],
    defaultOperator: "equal",
  },
  date: { operators: calendarOperators, defaultOperator: "age_in" },
  datetime: { operators: calendarOperators, defaultOperator: "age_in" },
  tag: {
    operators: [
      { id: "equal", labelKey: "recordUi.filterOperators.is", control: "tag" },
      { id: "not_equal", labelKey: "recordUi.filterOperators.isNot", control: "tag" },
      ...empty,
    ],
    defaultOperator: "equal",
  },
  multilookup: {
    operators: text.map((operator) =>
      operator.control === "text" ? { ...operator, control: "connected_to" as const } : operator,
    ),
    defaultOperator: "equal",
  },
  compound_address: {
    operators: [
      { id: "is_nearby", labelKey: "recordUi.filterOperators.isNearby", control: "address_nearby" },
    ],
    defaultOperator: "is_nearby",
  },
} as const satisfies Record<string, FilterOperatorDefinition>;
export const numericFilterOperators: FilterOperatorDefinition = catalog.currency;
const typedText: FilterOperatorDefinition = catalog.text;
const multiChoice: FilterOperatorDefinition = catalog.picklist;
const files: FilterOperatorDefinition = { operators: empty, defaultOperator: "is_not_empty" };
export const filterOperators = {
  ...catalog,
  integer: numericFilterOperators,
  bigint: numericFilterOperators,
  double: numericFilterOperators,
  textarea: typedText,
  autonumber: typedText,
  multiselectpicklist: multiChoice,
  multiselectlookup: catalog.lookup as FilterOperatorDefinition,
  imageupload: files,
  fileupload: files,
};
export type FilterFieldType = keyof typeof filterOperators;

/** Field types with observed editors but no Apply criteria contract yet. */
export const filterFieldTypesWithApplyBlocked = new Set<FilterFieldType>([
  "multilookup",
  "compound_address",
]);

export type AppliedFilterValue =
  | string
  | number
  | [number, number]
  | string[]
  | [string, string]
  | boolean
  | null;
export type DateUnit = "days" | "weeks" | "months";
export interface AppliedFilter {
  itemId: string;
  operatorId: FilterOperatorId;
  value: AppliedFilterValue;
  daysUnit?: DateUnit;
}
