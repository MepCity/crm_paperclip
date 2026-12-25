import type { FieldDefinition } from "../records/contract";
import { isCategoryPath } from "./report-categories";
import { recordCountModule, recordCountPath, splitPath } from "./report-relations";
import type { ReportAggregateFunction } from "./types";

const named = (field: FieldDefinition, ...names: string[]) =>
  names.includes(splitPath(field.apiName).field);

/** Number fields a report can add up. `id` and list-valued fields only look like numbers. */
export const isReportNumber = (field: FieldDefinition) =>
  !recordCountModule(field.apiName) &&
  (["integer", "currency", "double"].includes(field.dataType) ||
    (field.dataType === "bigint" && !named(field, "id", "Participants")));
export const isReportDate = (field: FieldDefinition) =>
  field.dataType === "date" || field.dataType === "datetime";
const NOT_GROUPED = ["textarea", "subform", "RRULE", "multireminder", "jsonarray"];
/** Fields whose values can head a group. */
export const isReportGroupable = (field: FieldDefinition) =>
  !recordCountModule(field.apiName) &&
  !named(field, "id", "Participants") &&
  !field.acceptsJsonArray &&
  !NOT_GROUPED.includes(field.dataType);

export function canReportAggregate(field: FieldDefinition, method: ReportAggregateFunction) {
  if (recordCountModule(field.apiName)) return method === "unique";
  if (isCategoryPath(field.apiName)) return false;
  if (method !== "unique") return isReportNumber(field);
  return (
    !field.masked &&
    isReportGroupable(field) &&
    ![
      "ALARM",
      "profileimage",
      "multiselectpicklist",
      "multiselectlookup",
      "imageupload",
      "fileupload",
    ].includes(field.dataType)
  );
}

export function recordCountField(module: string): FieldDefinition {
  return {
    apiName: recordCountPath(module),
    label: module,
    dataType: "integer",
    views: { view: true, create: false, edit: false, quickCreate: false },
    required: false,
    readOnly: true,
    unique: false,
    massUpdate: false,
    custom: true,
  };
}

export function reportCategoryKind(field: FieldDefinition) {
  if (field.masked || isCategoryPath(field.apiName)) return null;
  if (isReportNumber(field)) return "number";
  return field.dataType === "picklist" ? "picklist" : null;
}
