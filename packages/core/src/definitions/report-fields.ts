import type { FieldDefinition } from "../records/contract";

/** Number fields a report can add up. `id` and list-valued fields only look like numbers. */
export const isReportNumber = (field: FieldDefinition) =>
  ["integer", "currency", "double"].includes(field.dataType) ||
  (field.dataType === "bigint" && !["id", "Participants"].includes(field.apiName));
export const isReportDate = (field: FieldDefinition) =>
  field.dataType === "date" || field.dataType === "datetime";
const NOT_GROUPED = ["textarea", "subform", "RRULE", "multireminder", "jsonarray"];
/** Fields whose values can head a group. */
export const isReportGroupable = (field: FieldDefinition) =>
  field.apiName !== "id" &&
  field.apiName !== "Participants" &&
  !field.acceptsJsonArray &&
  !NOT_GROUPED.includes(field.dataType);
