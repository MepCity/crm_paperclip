import { checkboxNames, storedValue, withCheckboxes } from "./checkboxes";
import type {
  FieldDataType,
  FieldDefinition,
  FieldValue,
  JsonObject,
  JsonValue,
  ModuleApiName,
  PicklistOption,
} from "./contract";
import { isFileField, type UploadFormat } from "./files";
import type { FormulaFormat } from "./formula";
import { isJsonObject } from "./json";

/** One question that every row of a subform answers. */
export interface SubformColumn {
  apiName: string;
  label: string;
  dataType: FieldDataType;
  /** Asked for in every row that holds something. */
  required?: true;
  maxLength?: number;
  decimalPlaces?: number;
  percent?: true;
  picklist?: readonly PicklistOption[];
  lookup?: { module: ModuleApiName };
  /** Worked out from the other columns of the row. */
  formula?: FormulaFormat;
  tooltip?: string;
  /** How many files a cell holds. */
  upload?: UploadFormat;
  /** Its values are set by the fixed rows. */
  given?: true;
}

/** A list of rows that a record keeps in one of its fields. */
export interface SubformFormat {
  /** `standard`: rows are added as needed. `fixed`: every record has the same rows to fill in. */
  type: "standard" | "fixed";
  columns: readonly SubformColumn[];
  /** Rows a record can hold; a fixed subform has the rows below. */
  maxRows: number;
  /** Whether the rows can be put in another order. */
  reorder: boolean;
  /** The product's own rows: its names are known in every language, others are typed. */
  system?: true;
  /** The lookup column through which several rows are added at once. */
  bulkAdd?: string;
  /** The column that names a row in the timeline, instead of its number. */
  title?: string;
  rows?: readonly { id: string; values: Readonly<Record<string, string>> }[];
  /** Columns taken out earlier. The rows still hold their values, so no other gets their name. */
  removed?: readonly string[];
}

/** Limits of the reference CRM. */
export const MAX_SUBFORMS = 5;
export const MAX_SUBFORM_COLUMNS = 25;
export const MAX_SUBFORM_ROWS = 100;
export const DEFAULT_SUBFORM_ROWS = 25;
export const MAX_FIXED_ROWS = 25;
export const NO_SUBFORM_MODULES: ReadonlySet<string> = new Set([
  "Tasks",
  "Calls",
  "Events",
  "Price_Books",
]);
export const SUBFORM_COLUMN_TYPES = [
  "text",
  "textarea",
  "picklist",
  "multiselectpicklist",
  "integer",
  "currency",
  "double",
  "bigint",
  "email",
  "phone",
  "website",
  "date",
  "datetime",
  "boolean",
  "lookup",
  "ownerlookup",
  "fileupload",
] as const satisfies readonly FieldDataType[];
/** Columns whose value can name a row. A linked record is left out, as not everybody may see it. */
export const SUBFORM_TITLE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "picklist",
  "integer",
  "bigint",
  "email",
  "phone",
  "website",
]);

type SubformField = Pick<FieldDefinition, "subform">;
/** A list of rows the organization added; product lines of documents are none. */
export const isSubform = <T extends SubformField>(
  field: T,
): field is T & { subform: SubformFormat } => field.subform !== undefined;

const views = { view: true, create: true, edit: true, quickCreate: false };
const columns = new WeakMap<SubformFormat, readonly FieldDefinition[]>();
/** The columns as fields, so a cell is checked, shown and compared like a field of its type. */
export function subformColumns({ subform }: SubformField): readonly FieldDefinition[] {
  if (!subform) return [];
  const known =
    columns.get(subform) ??
    subform.columns.map(
      ({ required, given, ...column }): FieldDefinition => ({
        ...column,
        ...(column.dataType === "multiselectpicklist" || isFileField(column)
          ? { acceptsJsonArray: true }
          : {}),
        required: required === true,
        readOnly: given === true || column.formula !== undefined,
        unique: false,
        massUpdate: false,
        views,
        custom: subform.system !== true,
      }),
    );
  columns.set(subform, known);
  return known;
}

export type SubformRow = JsonObject & { id?: string };
export const subformRows = (value: unknown): readonly SubformRow[] =>
  Array.isArray(value) ? value.filter((row): row is SubformRow => isJsonObject(row)) : [];

/** A cell nobody filled in; an unticked box is one too. */
const isBlankCell = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  (typeof value === "string" && !value.trim()) ||
  (Array.isArray(value) && value.length === 0);
/** Whether nobody has entered anything in the row. */
export const isBlankRow = (row: SubformRow): boolean =>
  Object.entries(row).every(([name, value]) => name === "id" || isBlankCell(value));

/**
 * The rows as a reader gets them: a value for every column in use and none for others. A fixed
 * subform has all its rows, with what the settings say about each.
 */
export function shownRows(field: FieldDefinition, value: FieldValue | undefined): SubformRow[] {
  const { subform } = field;
  if (!subform) return [];
  const shown = (id: string | undefined, row: SubformRow | undefined, given = {}): SubformRow => ({
    ...(id === undefined ? {} : { id }),
    ...Object.fromEntries(
      subform.columns.map((column) => [column.apiName, storedValue(column, row?.[column.apiName])]),
    ),
    ...given,
  });
  const stored = subformRows(value);
  if (subform.type === "standard") return stored.map((row) => shown(row.id, row));
  const byId = new Map(stored.map((row) => [row.id, row]));
  return (subform.rows ?? []).map(({ id, values }) => shown(id, byId.get(id), values));
}

/** Stored values with the checkboxes of their rows; the same object when none was missing. */
export function withRowCheckboxes(
  values: Readonly<Record<string, FieldValue>>,
  fields: readonly FieldDefinition[],
): Readonly<Record<string, FieldValue>> {
  let filled: Record<string, FieldValue> | undefined;
  for (const field of fields.filter(isSubform)) {
    const names = checkboxNames(subformColumns(field));
    const rows = values[field.apiName];
    if (!names.length || !Array.isArray(rows)) continue;
    const next = rows.map((row) => (isJsonObject(row) ? withCheckboxes(row, names) : row));
    if (next.every((row, index) => row === rows[index])) continue;
    filled ??= { ...values };
    filled[field.apiName] = next;
  }
  return filled ?? values;
}

/** What changed between two versions of the rows, told without the values of the cells. */
export interface SubformRowChange {
  kind: "added" | "removed" | "changed" | "moved";
  /** Place of the row, from 1; of a removed row, the place it had. */
  number: number;
  title: string | null;
  /** In the team of a deal: the person, named when the entry is read, and another access. */
  user?: string;
  access?: { old: string; new: string };
}
export function rowChanges(
  field: FieldDefinition,
  before: FieldValue | undefined,
  after: FieldValue | undefined,
  same: (a: SubformRow, b: SubformRow) => boolean,
): SubformRowChange[] {
  const [old, next] = [shownRows(field, before), shownRows(field, after)];
  const column = subformColumns(field).find(({ apiName }) => apiName === field.subform?.title);
  const describe = (kind: SubformRowChange["kind"], row: SubformRow, index: number) => {
    const value = column ? row[column.apiName] : null;
    const title = column?.picklist?.find((option) => option.storedValue === value)?.displayValue;
    return {
      kind,
      number: index + 1,
      title: title ?? (value == null || typeof value === "object" ? null : String(value)),
    };
  };
  const known = new Map(old.map((row, index) => [row.id, { row, index }]));
  const kept = new Set(next.map((row) => row.id));
  const stayed = old.filter((row) => kept.has(row.id)).map((row) => row.id);
  const changes = old.flatMap((row, index) =>
    kept.has(row.id) ? [] : [describe("removed", row, index)],
  );
  let place = 0;
  for (const [index, row] of next.entries()) {
    const found = known.get(row.id);
    if (!found) {
      changes.push(describe("added", row, index));
      continue;
    }
    if (!same(found.row, row)) changes.push(describe("changed", row, index));
    else if (stayed[place] !== row.id) changes.push(describe("moved", row, index));
    place++;
  }
  return changes;
}
