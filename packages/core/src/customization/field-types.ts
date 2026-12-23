import type { FieldDataType, PicklistColor } from "../records/contract";

/** What the settings and the validation both know about field types; safe in the browser. */
/** Types an organization can add; percent is a decimal and a user field an owner lookup. */
export const ADDABLE_FIELD_TYPES = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "multiselectpicklist",
  "integer",
  "currency",
  "double",
  "bigint",
  "boolean",
  "date",
  "datetime",
  "lookup",
  "multiselectlookup",
  "ownerlookup",
  "autonumber",
  "subform",
  "imageupload",
  "fileupload",
] as const satisfies readonly FieldDataType[];
/** The reference lets a radio field offer no more options than this. */
export const MAX_RADIO_OPTIONS = 3;
/** The colours an option can have, in the order they are offered. */
export const PICKLIST_COLORS = [
  "gray",
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
] as const satisfies readonly PicklistColor[];
/** Fields whose values identify a record can be unique. */
export const UNIQUE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "email",
  "phone",
  "website",
  "integer",
  "bigint",
  "double",
  "currency",
]);
export const DECIMAL_TYPES: ReadonlySet<string> = new Set(["currency", "double"]);
export const DEFAULTLESS_TYPES: ReadonlySet<string> = new Set([
  "lookup",
  "multiselectlookup",
  "ownerlookup",
  "autonumber",
  "subform",
  "imageupload",
  "fileupload",
  "profileimage",
]);
