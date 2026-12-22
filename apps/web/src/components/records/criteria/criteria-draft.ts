import { zonedDay } from "@crm/core/format";
import type { Comparator, Criteria, FieldDefinition, FieldValue } from "@crm/core/records";
import { isCalendarDate } from "@/lib/records/calendar-date";

export interface CriteriaRow {
  id: number;
  field: string;
  comparator: Comparator;
  value: FieldValue;
  /** Upper end, only for `between` and `not_between`. */
  valueTo: FieldValue;
}
export interface CriteriaDraft {
  join: "and" | "or";
  rows: readonly CriteriaRow[];
}

export const EMPTY_CRITERIA: CriteriaDraft = { join: "and", rows: [] };

const TEXT = ["text", "textarea", "email", "phone", "website"];
const NUMBER = ["integer", "currency", "double"];
const EMPTINESS: readonly Comparator[] = ["is_empty", "is_not_empty"];
const RANGES: readonly Comparator[] = ["between", "not_between"];

export const isNumericField = (field: FieldDefinition) => NUMBER.includes(field.dataType);
export const isDayField = (field: FieldDefinition) =>
  field.dataType === "date" || field.dataType === "datetime";
export const needsNoValue = (comparator: Comparator) => EMPTINESS.includes(comparator);
export const needsRange = (comparator: Comparator) => RANGES.includes(comparator);

/** The comparators the record service evaluates for this field; an empty list hides the field. */
export function comparatorsFor(field: FieldDefinition): readonly Comparator[] {
  if (field.apiName === "Tag" || field.acceptsJsonArray) return [];
  if (TEXT.includes(field.dataType))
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
  if (field.dataType === "lookup") return EMPTINESS;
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

/** Older reports store an exact instant; the editor compares by its day in the zone. */
const dayOfInstant = (value: FieldValue | undefined, timeZone: string): FieldValue =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value))
    ? zonedDay(new Date(value), timeZone)
    : (value ?? null);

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
    const range = needsRange(leaf.comparator) && Array.isArray(leaf.value);
    if (typeof leaf.value === "object" && leaf.value !== null && !range) return null;
    const [value, valueTo] = range ? (leaf.value as FieldValue[]) : [leaf.value as FieldValue];
    rows.push({
      id: rows.length + 1,
      field: leaf.field,
      comparator: leaf.comparator,
      value: dayOfInstant(value, timeZone),
      valueTo: dayOfInstant(valueTo, timeZone),
    });
  }
  return { join: "group" in criteria ? criteria.groupOperator : "and", rows };
}

export function criteriaFromDraft(draft: CriteriaDraft): Criteria | null {
  const leaves = draft.rows.map((row) => ({
    field: row.field,
    comparator: row.comparator,
    value: needsNoValue(row.comparator)
      ? null
      : needsRange(row.comparator)
        ? [row.value, row.valueTo]
        : row.value,
  })) as Criteria[];
  if (leaves.length === 0) return null;
  return leaves.length === 1
    ? (leaves[0] as Criteria)
    : { groupOperator: draft.join, group: leaves };
}

function filled(field: FieldDefinition, value: FieldValue): boolean {
  if (isNumericField(field)) return typeof value === "number" && Number.isFinite(value);
  if (isDayField(field)) return typeof value === "string" && isCalendarDate(value);
  if (field.dataType === "boolean") return typeof value === "boolean";
  return typeof value === "string" && value.trim() !== "";
}

/** Whether a row can be sent as it is. */
export function isRowComplete(row: CriteriaRow, fields: readonly FieldDefinition[]): boolean {
  const field = fields.find((candidate) => candidate.apiName === row.field);
  if (!field || !comparatorsFor(field).includes(row.comparator)) return false;
  if (needsNoValue(row.comparator)) return true;
  if (!filled(field, row.value)) return false;
  if (!needsRange(row.comparator)) return true;
  return (
    filled(field, row.valueTo) && (row.value as string | number) <= (row.valueTo as string | number)
  );
}

export const isDraftComplete = (draft: CriteriaDraft, fields: readonly FieldDefinition[]) =>
  draft.rows.every((row) => isRowComplete(row, fields));
