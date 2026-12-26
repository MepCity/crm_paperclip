import type { FieldDataType, FieldDefinition, PicklistColor } from "../records/contract";

/** What the settings and the validation both know about field types; safe in the browser. */
/** Types an organization can add; percent is a decimal and a user field an owner lookup. */
export const ADDABLE_FIELD_TYPES = [
  "text",
  "textarea",
  "address",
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
/** Longest text an option of a pick list or global set can carry. */
export const MAX_OPTION_LENGTH = 120;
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
  "address",
  "lookup",
  "multiselectlookup",
  "ownerlookup",
  "autonumber",
  "subform",
  "imageupload",
  "fileupload",
  "profileimage",
]);

/** How many fields the business card of a record page can have. */
export const BUSINESS_CARD_LIMIT = 5;

/** Rows, pictures, files and opaque schedules do not fit into one line of the card. */
const NOT_ON_CARD: ReadonlySet<string> = new Set([
  "address",
  "subform",
  "profileimage",
  "imageupload",
  "fileupload",
  "ALARM",
  "RRULE",
  "multireminder",
]);
export const fitsBusinessCard = (field: Pick<FieldDefinition, "dataType" | "views"> | undefined) =>
  field?.views.view === true && !NOT_ON_CARD.has(field.dataType);

export { MAX_FILE_FIELDS } from "../records/files";
export { MAX_MULTI_LOOKUPS } from "../records/multi-lookup";
export { MAX_ROLLUPS } from "../records/rollup";
export { MAX_SUBFORMS, NO_SUBFORM_MODULES } from "../records/subform";
