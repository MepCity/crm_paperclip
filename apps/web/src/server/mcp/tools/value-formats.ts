import { ValidationError } from "@crm/core/errors";
import {
  type FieldDefinition,
  lookupTargetModules,
  type ModuleMetadata,
  subformColumns,
} from "@crm/core/records";
import { z } from "zod";

/** The values of one record. Fields differ between organizations, so the module checks them. */
export const valuesInput = z.record(z.string().min(1).max(100), z.unknown());

/** For the descriptions of the tools that write. */
export const VALUE_FORMATS = `Values by field type (getFields gives the types):
- text, e-mail, phone, website: text. Letters such as ş, ğ and İ are kept as they are.
- pick list: exactly one stored value from the options of getFields, not its label. Multi-select: a list of them.
- integer, currency, double: a JSON number with a point for decimals and no separators or symbols, 1250.5 for 1.250,50 TL. A currency amount is in the currency of the record. bigint: digits as text.
- boolean: true or false. date: "2026-12-24".
- datetime: with seconds and the offset or Z, "2026-12-24T14:30:00+03:00". getOrganization gives the time zone of the person.
- lookup: the id of the record as text. When getFields names several modules in leads_to: {"module": "Contacts", "id": "…"}. Multi-select lookup: a list of ids.
- owner and other users: the id from getUsers.
- subform and product lines: the whole list of rows, each an object by the columns of getFields. The list replaces the stored one; keep the id of a row that stays. A product line has at least Product_Name (id of a product), Quantity and List_Price.
- null empties a field.
Files, pictures, tags and read-only fields cannot be written here.`;

/** Lookup cells of product lines, which are no columns that the organization defines. */
const LINE_LOOKUPS: Readonly<Record<string, string>> = {
  Product_Name: "Products",
  Price_Book_Name: "Price_Books",
};
/** What a list or a record leaves off a long text (`shorten` in values.ts). */
const CUT_TEXT = /… \[\d+ characters in all\]$/;

const isCut = (value: unknown): boolean =>
  typeof value === "string"
    ? CUT_TEXT.test(value)
    : typeof value === "object" && value !== null && Object.values(value).some(isCut);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A bare id, or a reference without its module, as the API wants references. */
function reference(value: unknown, module?: string): unknown {
  const ref = typeof value === "string" ? { id: value } : value;
  return module && isObject(ref) && !("module" in ref) ? { module, ...ref } : ref;
}

function wireRows(field: FieldDefinition, rows: readonly unknown[]): unknown[] {
  const columns = subformColumns(field);
  return rows.map((row) =>
    isObject(row)
      ? Object.fromEntries(
          Object.entries(row).map(([name, value]) => {
            const column = columns.find(({ apiName }) => apiName === name);
            const module = column ? column.lookup?.module : LINE_LOOKUPS[name];
            const isLookup = column ? column.dataType === "lookup" : module !== undefined;
            return [name, isLookup && value !== null ? reference(value, module) : value];
          }),
        )
      : row,
  );
}

function wireValue(field: FieldDefinition, value: unknown): unknown {
  if (value === null) return null;
  const [module, ...others] = lookupTargetModules(field);
  if (field.dataType === "lookup") return reference(value);
  if (field.dataType === "ownerlookup" && !field.acceptsJsonArray) return reference(value);
  if (!Array.isArray(value)) return value;
  if (field.dataType === "multiselectlookup")
    return value.map((item) => reference(item, others.length ? undefined : module));
  return field.dataType === "subform" ? wireRows(field, value) : value;
}

/**
 * One record as the API takes it: ids may stand alone. A text that an answer of ours cut off is
 * refused, because writing it back would lose its end.
 */
export function wireRecord(
  { fields }: Pick<ModuleMetadata, "fields">,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const cut = Object.entries(values).filter(([, value]) => isCut(value));
  if (cut.length)
    throw new ValidationError(
      Object.fromEntries(
        cut.map(([name]) => [
          name,
          ["This text was cut off in an answer. Leave the field out, or send the whole text."],
        ]),
      ),
    );
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const field = fields.find(({ apiName }) => apiName === name);
      return [name, field ? wireValue(field, value) : value];
    }),
  );
}

const OPTIONS_SHOWN = 30;

/** What a value of this field looks like, for whoever sent one that was refused. */
export function formatOf(field: FieldDefinition): string {
  const options = (field.picklist ?? []).map(({ storedValue }) => storedValue);
  const listed = `${options.slice(0, OPTIONS_SHOWN).join(" | ")}${
    options.length > OPTIONS_SHOWN ? " | … (getFields gives all)" : ""
  }`;
  const longest = field.maxLength ? ` of at most ${field.maxLength} characters` : "";
  const modules = lookupTargetModules(field);
  switch (field.dataType) {
    case "picklist":
      return `one of: ${listed}`;
    case "multiselectpicklist":
      return `a list of: ${listed}`;
    case "integer":
      return "a whole number";
    case "currency":
    case "double":
      return "a number such as 1250.5";
    case "bigint":
      return "digits as text";
    case "boolean":
      return "true or false";
    case "date":
      return "a day as YYYY-MM-DD";
    case "datetime":
      return "a time with its offset, such as 2026-12-24T14:30:00+03:00";
    case "ownerlookup":
      return "the id of a user from getUsers";
    case "lookup":
      return modules.length > 1
        ? `{"module": "${modules[0]}", "id": "…"}, module one of: ${modules.join(", ")}`
        : `the id of a record of ${modules[0]}`;
    case "multiselectlookup":
      return `a list of ids of records of ${modules.join(", ")}`;
    case "subform":
      return "a list of rows, each an object by the columns of getFields";
    case "email":
      return `an e-mail address${longest}`;
    case "website":
      return `a web address${longest}`;
    case "phone":
      return `a phone number${longest}`;
    default:
      return `text${longest}`;
  }
}
