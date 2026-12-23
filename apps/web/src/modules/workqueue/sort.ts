import type { FieldDefinition, SortSpec } from "@crm/core/records";

const NO_SORT = ["ALARM", "RRULE", "subform", "multireminder"];
export const isQueueSortable = (field: FieldDefinition) =>
  !field.acceptsJsonArray && !NO_SORT.includes(field.dataType);

/** The order named by the address, when it is a column of the queue. */
export function queueSort(
  sort: SortSpec | undefined,
  columns: readonly FieldDefinition[],
): { sort?: SortSpec } {
  const field = columns.find((column) => column.apiName === sort?.field);
  return sort && field && isQueueSortable(field) ? { sort } : {};
}

/** Reads the `sort` address parameter: a field name, with a leading minus for descending. */
export function parseQueueSort(value: unknown): SortSpec | undefined {
  const match = typeof value === "string" ? /^(-?)(\w{1,100})$/.exec(value) : null;
  return match?.[2] ? { field: match[2], order: match[1] ? "desc" : "asc" } : undefined;
}
export const queueSortParam = ({ field, order }: SortSpec) =>
  order === "desc" ? `-${field}` : field;
