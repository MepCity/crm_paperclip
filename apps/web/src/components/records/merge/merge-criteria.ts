import { type FormatOptions, formatNumberInput, parseNumberInput } from "@crm/core/format";
import type {
  Comparator,
  Criteria,
  FieldDefinition,
  FieldValue,
  RecordData,
} from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { calendarShapeToDisplayDate } from "@/lib/records/calendar-date";
import { displayDateToIso } from "@/lib/records/filter-date-input";

export type MergeGroupOperator = "and" | "or";

export interface MergeCriterionRow {
  id: string;
  fieldApiName: string;
  comparator: Comparator;
  value: string;
}

export function comparatorForField(field: FieldDefinition): Comparator {
  if (field.dataType === "text" || field.dataType === "textarea" || field.dataType === "email") {
    return "contains";
  }
  return "equal";
}

/** The value of a record as a person would type it. */
export function fieldValueToCriterionString(
  value: FieldValue | undefined,
  field: FieldDefinition,
  format: FormatOptions,
): string {
  if (field.dataType === "date" && typeof value === "string")
    return calendarShapeToDisplayDate(value, format.datePattern);
  if (typeof value === "number") return formatNumberInput(value, format);
  if (field.dataType === "picklist")
    return field.picklist?.find((option) => option.storedValue === value)?.displayValue ?? "";
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  if (typeof value === "object" && "name" in value && typeof value.name === "string") {
    return value.name;
  }
  return "";
}

export function initialCriterionRows(
  fields: readonly FieldDefinition[],
  source: RecordData,
  format: FormatOptions,
): MergeCriterionRow[] {
  return fields.map((field, index) => ({
    id: `criterion-${index}`,
    fieldApiName: field.apiName,
    comparator: comparatorForField(field),
    value: fieldValueToCriterionString(source.fields[field.apiName], field, format),
  }));
}

/** Typed text as the value the field stores; other text stays and the search refuses it. */
function criterionValue(field: FieldDefinition | undefined, text: string, format: FormatOptions) {
  switch (field?.dataType) {
    case "integer":
    case "bigint":
    case "double":
    case "currency": {
      const number = parseNumberInput(text, format);
      return number.kind === "number" ? number.value : text;
    }
    case "date":
      return displayDateToIso(text, format.datePattern) ?? text;
    case "picklist":
      return (
        field.picklist?.find(
          (option) =>
            foldCase(option.displayValue) === foldCase(text) || option.storedValue === text,
        )?.storedValue ?? text
      );
    default:
      return text;
  }
}

const stageOf = (fields: readonly FieldDefinition[]) =>
  fields.find((field) => field.apiName === "Stage")?.picklist ?? [];

/** Whether the record sits in a stage that ends it; such a record is merged with no other. */
export function isInClosedStage(fields: readonly FieldDefinition[], record: RecordData): boolean {
  const category = stageOf(fields).find((option) => option.storedValue === record.fields.Stage)
    ?.stage?.category;
  return category !== undefined && category !== "Open";
}

/** The search without the records in a closed stage. */
export function withOpenStages(
  criteria: Criteria | undefined,
  fields: readonly FieldDefinition[],
): Criteria | undefined {
  const closed = stageOf(fields)
    .filter((option) => option.stage && option.stage.category !== "Open")
    .map(
      (option): Criteria => ({
        field: "Stage",
        comparator: "not_equal",
        value: option.storedValue,
      }),
    );
  const group = [...(criteria ? [criteria] : []), ...closed];
  return group.length > 1 ? { groupOperator: "and", group } : group[0];
}

export function buildMergeSearchCriteria(
  rows: readonly MergeCriterionRow[],
  groupOperator: MergeGroupOperator,
  fields: readonly FieldDefinition[],
  format: FormatOptions,
): Criteria | undefined {
  const active = rows.filter((row) => row.value.trim().length > 0);
  if (active.length === 0) return undefined;
  const group: Criteria[] = active.map((row) => ({
    field: row.fieldApiName,
    comparator: row.comparator,
    value: criterionValue(
      fields.find((field) => field.apiName === row.fieldApiName),
      row.value.trim(),
      format,
    ),
  }));
  if (group.length === 1) return group[0];
  return { groupOperator, group };
}
