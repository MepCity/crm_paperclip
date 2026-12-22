import type { FieldDefinition } from "../records/contract";
import { splitPath } from "./report-relations";

const named = (field: FieldDefinition, ...names: string[]) =>
  names.includes(splitPath(field.apiName).field);

/** Number fields a report can add up. `id` and list-valued fields only look like numbers. */
export const isReportNumber = (field: FieldDefinition) =>
  ["integer", "currency", "double"].includes(field.dataType) ||
  (field.dataType === "bigint" && !named(field, "id", "Participants"));
export const isReportDate = (field: FieldDefinition) =>
  field.dataType === "date" || field.dataType === "datetime";
const NOT_GROUPED = ["textarea", "subform", "RRULE", "multireminder", "jsonarray"];
/** Fields whose values can head a group. */
export const isReportGroupable = (field: FieldDefinition) =>
  !named(field, "id", "Participants") &&
  !field.acceptsJsonArray &&
  !NOT_GROUPED.includes(field.dataType);
