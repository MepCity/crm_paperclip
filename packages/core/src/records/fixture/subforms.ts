import { errorText, type FieldErrorInput, ValidationError } from "../../errors";
import { checkboxNames, withCheckboxes } from "../checkboxes";
import type { FieldDefinition, FieldValue, JsonValue, RecordInput } from "../contract";
import { isJsonObject } from "../json";
import {
  isBlankRow,
  isSubform,
  type SubformRow,
  shownRows,
  subformColumns,
  subformRows,
} from "../subform";

type Fields = Readonly<Record<string, FieldValue>>;
/** A cell of an error, as the forms and the product lines name it. */
const cellKey = (field: string, row: number, column?: string) =>
  `${field}[${row}]${column ? `.${column}` : ""}`;

const isRef = (value: unknown): value is { module: string; id: string } =>
  typeof value === "object" && value !== null && "module" in value && "id" in value;

/**
 * Rows as they are checked and stored: without empty rows and cells, without what the columns work
 * out themselves, and each with an id of its own. Anything that is no row stays and is refused.
 */
export function normalizedRows(
  field: FieldDefinition,
  value: FieldValue,
  normalize: (row: RecordInput, columns: readonly FieldDefinition[]) => RecordInput,
): FieldValue {
  if (!field.subform || !Array.isArray(value)) return value;
  const columns = subformColumns(field);
  const given = new Set(columns.filter((column) => column.readOnly).map(({ apiName }) => apiName));
  const ids = new Set<string>();
  const rows = (value as readonly JsonValue[]).flatMap((row): JsonValue[] => {
    if (!isJsonObject(row)) return [row];
    const { id, ...cells } = row;
    const entered = Object.fromEntries(Object.entries(cells).filter(([name]) => !given.has(name)));
    const kept = Object.fromEntries(
      Object.entries(normalize(entered as RecordInput, columns)).flatMap(([name, cell]) =>
        cell === null || cell === undefined
          ? []
          : [[name, isRef(cell) ? { module: cell.module, id: cell.id } : cell]],
      ),
    ) as SubformRow;
    if (isBlankRow(kept)) return [];
    const own = typeof id === "string" && id.length > 0 && id.length <= 50 && !ids.has(id);
    // The global one: this file comes to the browser with the conditions, and `node:crypto` would
    // bring 130 KB of stand-ins along.
    const rowId = own ? id : crypto.randomUUID();
    ids.add(rowId);
    return [{ id: rowId, ...withCheckboxes(kept, checkboxNames(columns)) }];
  });
  if (!rows.length) return null;
  if (field.subform.type === "fixed") {
    const order = (field.subform.rows ?? []).map((row) => row.id);
    const place = (row: JsonValue) => order.indexOf(isJsonObject(row) ? String(row.id) : "");
    rows.sort((a, b) => place(a) - place(b));
  }
  return rows;
}

/** Runs a check on every row and tells its errors with the place of the cell. */
export function checkRows(
  field: FieldDefinition,
  value: FieldValue | undefined,
  check: (cells: RecordInput, columns: readonly FieldDefinition[], row: SubformRow) => void,
): FieldErrorInput {
  const errors: FieldErrorInput = {};
  const columns = subformColumns(field).filter((column) => !column.readOnly);
  const known = new Set(field.subform?.columns.map((column) => column.apiName));
  const entered = new Set(columns.map((column) => column.apiName));
  for (const [index, row] of subformRows(value).entries()) {
    const cells = Object.fromEntries(
      Object.entries(row).filter(
        ([name]) => name !== "id" && (entered.has(name) || !known.has(name)),
      ),
    );
    if (isBlankRow(cells)) continue;
    try {
      check(cells as RecordInput, columns, row);
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      for (const [column, texts] of Object.entries(error.fieldErrors))
        errors[cellKey(field.apiName, index, column)] = texts.map(
          (text, at) => error.fieldErrorTexts?.[column]?.[at] ?? text,
        );
    }
  }
  return errors;
}

/** Limits of the list itself. */
export function rowListErrors(field: FieldDefinition, value: FieldValue): FieldErrorInput {
  const { subform } = field;
  if (!subform || value === null) return {};
  if (!Array.isArray(value) || subformRows(value).length !== value.length)
    return { [field.apiName]: [errorText("concurrentRowsRequired", "Send a list of rows.")] };
  if (subform.type === "standard" && value.length > subform.maxRows)
    return {
      [field.apiName]: [
        errorText("subformRowLimit", `At most ${subform.maxRows} rows are possible.`, {
          max: String(subform.maxRows),
        }),
      ],
    };
  const known = new Set(subform.rows?.map((row) => row.id));
  if (subform.type === "fixed" && subformRows(value).some((row) => !known.has(row.id ?? "")))
    return { [field.apiName]: [errorText("subformFixedRows", "The rows of this list are fixed.")] };
  return {};
}

/**
 * The rows without cells of columns that are gone and without links to deleted records, so an old
 * record can be written again.
 */
export function currentRows(
  fields: readonly FieldDefinition[],
  values: Fields,
  exists: (module: string, id: string) => boolean,
): Fields {
  const next: Record<string, FieldValue> = {};
  for (const field of fields.filter(isSubform))
    if (values[field.apiName] != null)
      next[field.apiName] = shownRows(field, values[field.apiName]).map(
        (row) =>
          Object.fromEntries(
            Object.entries(row).map(([name, cell]) => [
              name,
              isRef(cell) && !exists(cell.module, cell.id) ? null : cell,
            ]),
          ) as SubformRow,
      );
  return Object.keys(next).length ? { ...values, ...next } : values;
}

/**
 * Somebody who saves a row cannot see its link to a record in the recycle bin; it stays, so it is
 * there again when that record is restored.
 */
export function withHiddenLinks(
  fields: readonly FieldDefinition[],
  input: RecordInput,
  stored: Fields,
  recoverable: (module: string, id: string) => boolean,
): RecordInput {
  const next: Record<string, FieldValue> = {};
  for (const field of fields.filter(isSubform)) {
    const rows = subformRows(input[field.apiName]);
    const links = subformColumns(field).filter((column) => column.dataType === "lookup");
    if (!rows.length || !links.length) continue;
    const before = new Map(subformRows(stored[field.apiName]).map((row) => [row.id, row]));
    next[field.apiName] = rows.map((row) => {
      const lost = links.flatMap(({ apiName }) => {
        const ref = before.get(row.id)?.[apiName];
        return row[apiName] == null && isRef(ref) && recoverable(ref.module, ref.id)
          ? [[apiName, ref] as const]
          : [];
      });
      return lost.length ? { ...row, ...Object.fromEntries(lost) } : row;
    });
  }
  return Object.keys(next).length ? { ...input, ...next } : input;
}

/** Rows that named a merged-away record name the one that stays. */
export function relinkedRows(
  field: FieldDefinition,
  value: FieldValue | undefined,
  module: string,
  removed: ReadonlySet<string>,
  masterId: string,
): FieldValue {
  let changed = false;
  const rows = subformRows(value).map((row) => {
    const moved = subformColumns(field).flatMap(({ apiName }) => {
      const ref = row[apiName];
      return isRef(ref) && ref.module === module && removed.has(ref.id)
        ? [[apiName, { module, id: masterId }] as const]
        : [];
    });
    changed ||= moved.length > 0;
    return moved.length ? { ...row, ...Object.fromEntries(moved) } : row;
  });
  return changed ? rows : (value ?? null);
}
