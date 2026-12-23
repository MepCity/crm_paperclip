import type { FieldDefinition } from "@crm/core/records";
import type { FormKind } from "./query-form";

const KINDS: Partial<Record<FieldDefinition["dataType"], FormKind>> = {
  text: "text",
  textarea: "text",
  email: "text",
  phone: "text",
  website: "text",
  autonumber: "text",
  picklist: "text",
  integer: "number",
  double: "number",
  currency: "number",
  bigint: "number",
  date: "date",
  datetime: "date",
  boolean: "boolean",
  lookup: "other",
  ownerlookup: "other",
  multi_module_lookup: "other",
  multiselectpicklist: "other",
  multiselectlookup: "other",
};
/** Undefined for a field no query can name, such as a file. */
export const usableKind = (field: FieldDefinition): FormKind | undefined =>
  field.acceptsJsonArray && KINDS[field.dataType] ? "other" : KINDS[field.dataType];
export const kindOfField = (field: FieldDefinition): FormKind => usableKind(field) ?? "text";
