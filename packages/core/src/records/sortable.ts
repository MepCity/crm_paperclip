import { isCommentList } from "./comments";
import type { FieldDefinition } from "./contract";

/** Whether a list can be put in the order of the field. Who may do so is a matter of access. */
export const isSortable = (
  field: Pick<FieldDefinition, "apiName" | "dataType" | "acceptsJsonArray">,
): boolean =>
  (!field.acceptsJsonArray || isCommentList(field)) &&
  field.dataType !== "ALARM" &&
  field.dataType !== "RRULE";
