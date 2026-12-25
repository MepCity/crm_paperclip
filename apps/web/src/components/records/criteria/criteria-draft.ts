import { zonedDay } from "@crm/core/format";
import {
  type Comparator,
  type Criteria,
  type CriteriaPeriod,
  type CriteriaToken,
  type CriteriaValue,
  criteriaPattern,
  criteriaRows,
  type FieldDefinition,
  type FieldValue,
  isFileField,
} from "@crm/core/records";
import { isCalendarDate } from "@/lib/records/calendar-date";

export interface CriteriaRow {
  id: number;
  field: string;
  comparator: Comparator;
  value: CriteriaValue;
  /** Upper end, only for `between` and `not_between`. */
  valueTo: FieldValue;
}
export interface CriteriaDraft {
  join: "and" | "or";
  rows: readonly CriteriaRow[];
}

export const EMPTY_CRITERIA: CriteriaDraft = { join: "and", rows: [] };

const TEXT = ["text", "textarea", "email", "phone", "website"];
const NUMBER = ["integer", "currency", "double", "bigint"];
const EMPTINESS: readonly Comparator[] = ["is_empty", "is_not_empty"];
const RANGES: readonly Comparator[] = ["between", "not_between"];

export const isNumericField = (field: FieldDefinition) => NUMBER.includes(field.dataType);
export const isDayField = (field: FieldDefinition) =>
  field.dataType === "date" || field.dataType === "datetime";
export const needsNoValue = (comparator: Comparator) => EMPTINESS.includes(comparator);
export const needsRange = (comparator: Comparator) => RANGES.includes(comparator);

export const isCriteriaToken = (value: unknown): value is CriteriaToken =>
  typeof value === "object" && value !== null && "token" in value;

/** Days a condition can name without a date; they move along with the calendar. */
export const RELATIVE_DAYS: readonly ("TODAY" | CriteriaPeriod)[] = [
  "TODAY",
  "TOMORROW",
  "YESTERDAY",
  "TILL_YESTERDAY",
  "STARTING_TOMORROW",
  "THIS_WEEK",
  "PREVIOUS_WEEK",
  "THIS_MONTH",
  "PREVIOUS_MONTH",
  "THIS_YEAR",
  "PREVIOUS_YEAR",
  "NEXT_YEAR",
  "CURRENT_FY",
  "PREVIOUS_FY",
  "NEXT_FY",
  "CURRENT_FQ",
  "PREVIOUS_FQ",
  "NEXT_FQ",
];
export const relativeDay = (name: (typeof RELATIVE_DAYS)[number]): CriteriaToken =>
  name === "TODAY" ? { token: "TODAY" } : { token: "PERIOD", name };
export const relativeDayName = (
  value: CriteriaValue,
): (typeof RELATIVE_DAYS)[number] | undefined =>
  !isCriteriaToken(value)
    ? undefined
    : value.token === "TODAY"
      ? "TODAY"
      : value.token === "PERIOD"
        ? value.name
        : undefined;

/**
 * A stored value none of the inputs can show, such as "age in 30 days" of a ready-made view. It
 * stays as it is until another field, operator or value is chosen.
 */
export const isKeptValue = (field: FieldDefinition, row: Pick<CriteriaRow, "value">): boolean =>
  (isCriteriaToken(row.value) &&
    !(isDayField(field) && relativeDayName(row.value)) &&
    !(field.dataType === "ownerlookup" && row.value.token === "CURRENTUSER")) ||
  (Array.isArray(row.value) && field.dataType !== "multiselectpicklist");

/** The comparators the record service evaluates for this field; an empty list hides the field. */
export function comparatorsFor(field: FieldDefinition): readonly Comparator[] {
  if (field.dataType === "multiselectpicklist" && field.acceptsJsonArray)
    return ["equal", "not_equal", ...EMPTINESS];
  if (isFileField(field)) return EMPTINESS;
  if (field.dataType === "multiselectlookup") return ["equal", "not_equal", ...EMPTINESS];
  if (field.apiName === "Tag" || field.acceptsJsonArray) return [];
  if (field.dataType === "autonumber" || TEXT.includes(field.dataType))
    return [
      "equal",
      "not_equal",
      "contains",
      "not_contains",
      "starts_with",
      "ends_with",
      ...EMPTINESS,
    ];
  if (isNumericField(field))
    return [
      "equal",
      "not_equal",
      "less_than",
      "less_equal",
      "greater_than",
      "greater_equal",
      ...RANGES,
      ...EMPTINESS,
    ];
  if (isDayField(field)) return ["equal", "less_than", "greater_than", ...RANGES, ...EMPTINESS];
  if (field.dataType === "picklist" || field.dataType === "ownerlookup")
    return ["equal", "not_equal", ...EMPTINESS];
  if (field.dataType === "boolean") return ["equal"];
  if (field.dataType === "lookup") return ["equal", "not_equal", ...EMPTINESS];
  return [];
}

export function newRow(draft: CriteriaDraft): CriteriaRow {
  return {
    id: Math.max(0, ...draft.rows.map((row) => row.id)) + 1,
    field: "",
    comparator: "equal",
    value: null,
    valueTo: null,
  };
}

const isInstant = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));
/** Older reports store an exact instant; the editor compares by its day in the zone. */
const dayOfInstant = (value: CriteriaValue | undefined, timeZone: string): CriteriaValue =>
  isInstant(value) ? zonedDay(new Date(value), timeZone) : (value ?? null);
/** Such criteria are no longer accepted as they are stored, only with the day. */
export const holdsInstant = (criteria: Criteria | null) =>
  criteriaRows(criteria).some(({ value }) => [value].flat().some(isInstant));

/** One stored criterion as an editable row. */
export function rowFromLeaf(
  leaf: Extract<Criteria, { field: string }>,
  id: number,
  /** Given when exact instants stored by older reports should read as days. */
  timeZone?: string,
): CriteriaRow {
  const range = needsRange(leaf.comparator) && Array.isArray(leaf.value);
  const [value, valueTo] = range ? (leaf.value as FieldValue[]) : [leaf.value];
  return {
    id,
    field: leaf.field,
    comparator: leaf.comparator,
    value: timeZone ? dayOfInstant(value, timeZone) : (value ?? null),
    valueTo: (timeZone ? dayOfInstant(valueTo, timeZone) : (valueTo ?? null)) as FieldValue,
  };
}
export const leafFromRow = (row: CriteriaRow): Extract<Criteria, { field: string }> => ({
  field: row.field,
  comparator: row.comparator,
  value: needsNoValue(row.comparator)
    ? null
    : needsRange(row.comparator)
      ? [row.value as FieldValue, row.valueTo]
      : row.value,
});

/** Null when the stored criteria are nested deeper than the editor can show. */
export function draftFromCriteria(
  criteria: Criteria | null,
  timeZone: string,
): CriteriaDraft | null {
  if (!criteria) return EMPTY_CRITERIA;
  const leaves = "group" in criteria ? criteria.group : [criteria];
  const rows: CriteriaRow[] = [];
  for (const leaf of leaves) {
    if ("group" in leaf) return null;
    rows.push(rowFromLeaf(leaf, rows.length + 1, timeZone));
  }
  return { join: "group" in criteria ? criteria.groupOperator : "and", rows };
}

export function criteriaFromDraft(draft: CriteriaDraft): Criteria | null {
  const leaves: Criteria[] = draft.rows.map(leafFromRow);
  if (leaves.length === 0) return null;
  return leaves.length === 1
    ? (leaves[0] as Criteria)
    : { groupOperator: draft.join, group: leaves };
}

function filled(field: FieldDefinition, value: CriteriaValue): boolean {
  if (isNumericField(field)) return typeof value === "number" && Number.isFinite(value);
  if (isDayField(field)) return typeof value === "string" && isCalendarDate(value);
  if (field.dataType === "boolean") return typeof value === "boolean";
  if (field.dataType === "multiselectpicklist") return Array.isArray(value) && value.length > 0;
  if (field.dataType === "lookup" || field.dataType === "multiselectlookup")
    return typeof value === "object" && value !== null && "id" in value;
  return typeof value === "string" && value.trim() !== "";
}

/** Whether a row can be sent as it is. */
export function isRowComplete(row: CriteriaRow, fields: readonly FieldDefinition[]): boolean {
  const field = fields.find((candidate) => candidate.apiName === row.field);
  if (!field) return false;
  if (isCriteriaToken(row.value) || isKeptValue(field, row)) return !needsNoValue(row.comparator);
  if (!comparatorsFor(field).includes(row.comparator)) return false;
  if (needsNoValue(row.comparator)) return true;
  if (!filled(field, row.value)) return false;
  if (!needsRange(row.comparator)) return true;
  return (
    filled(field, row.valueTo) && (row.value as string | number) <= (row.valueTo as string | number)
  );
}

export const isDraftComplete = (draft: CriteriaDraft, fields: readonly FieldDefinition[]) =>
  draft.rows.every((row) => isRowComplete(row, fields));

/** Rows of criteria nested in any way, with how they combine. */
export interface PatternDraft {
  rows: readonly CriteriaRow[];
  pattern: string;
}
export const patternDraft = (criteria: Criteria | null, timeZone: string): PatternDraft => ({
  rows: criteriaRows(criteria).map((leaf, index) => rowFromLeaf(leaf, index + 1, timeZone)),
  pattern: criteriaPattern(criteria),
});
