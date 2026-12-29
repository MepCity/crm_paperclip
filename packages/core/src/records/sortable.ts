import { isCommentList } from "./comments";
import type { FieldDefinition } from "./contract";

/** Whether a list can be put in the order of the field. Who may do so is a matter of access. */
export const isSortable = (
  field: Pick<FieldDefinition, "apiName" | "dataType" | "acceptsJsonArray">,
): boolean =>
  (!field.acceptsJsonArray || isCommentList(field)) &&
  field.dataType !== "ALARM" &&
  field.dataType !== "RRULE";

/** What an order goes by: a field of the module, or one of the record that a lookup leads to. */
export interface SortedField {
  field: FieldDefinition;
  /** For `Contact.Email` the lookup `Contact` and the module that it leads to. */
  through?: { lookup: string; module: string };
}

/** Undefined where nobody can sort by `path`; `fieldsOf` leaves out what the asker may not see. */
export function sortedField(
  module: string,
  path: string,
  fieldsOf: (module: string) => readonly FieldDefinition[] | undefined,
): SortedField | undefined {
  const find = (of: string, name: string | undefined) =>
    fieldsOf(of)?.find(({ apiName }) => apiName === name);
  const own = find(module, path);
  if (own) return isSortable(own) ? { field: own } : undefined;
  const [lookup = "", name, ...more] = path.split(".");
  const link = more.length ? undefined : find(module, lookup);
  const target = link?.dataType === "lookup" ? link.lookup?.module : undefined;
  const field = target && find(target, name);
  return target && field && isSortable(field)
    ? { field, through: { lookup, module: target } }
    : undefined;
}
