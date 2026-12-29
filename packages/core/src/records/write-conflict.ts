import type {
  FieldDataType,
  FieldDefinition,
  FieldValue,
  JsonValue,
  RecordInput,
  WrittenValues,
} from "./contract";
import { isRestrictedId } from "./restricted";
import { canonicalJson, sameValue } from "./same-value";
import { type SubformRow, subformColumns, subformRows } from "./subform";

/** Whether a field holds rows that are compared and merged one by one. */
export const holdsRows = (field: Pick<FieldDefinition, "productLines" | "subform">): boolean =>
  Boolean(field.productLines || field.subform);

/** The two ways to enter the discount of a document: one value for whoever compares them. */
export const DISCOUNT_FIELDS = ["Discount", "Discount_Percentage"] as const;

/** The fields that are compared when these are sent: a discount with its other half. */
export function comparedNames(input: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const names = new Set(Object.keys(input));
  if (DISCOUNT_FIELDS.some((name) => names.has(name)))
    for (const name of DISCOUNT_FIELDS) names.add(name);
  return names;
}
/** What an editor saw of the fields it sends. */
export const seenOf = <T>(
  input: Readonly<Record<string, unknown>>,
  known: Readonly<Record<string, T>>,
): Record<string, T> =>
  Object.fromEntries(
    [...comparedNames(input)].flatMap((name) =>
      Object.hasOwn(known, name) ? [[name, known[name] as T]] : [],
    ),
  );

const unordered = new Set([
  "multiselectlookup",
  "multiselectpicklist",
  "fileupload",
  "imageupload",
]);
const setFields = new Set(["Header_Tax", "Line_Tax"]);

function referenceKey(value: unknown, multipleTargets = false, rowCell = false): unknown {
  if (value === null || typeof value !== "object" || !("id" in value)) return value;
  const id = rowCell && isRestrictedId(value.id) ? "restricted" : value.id;
  return multipleTargets && "module" in value ? { id, module: value.module } : id;
}

type Compared = Pick<FieldDefinition, "apiName" | "dataType" | "lookup">;

/** What of a value counts when two are compared. */
function writeKey(field: Compared, given: FieldValue | undefined, rowCell = false): unknown {
  const { apiName, dataType } = field;
  const set = unordered.has(dataType) || setFields.has(apiName);
  const key = (value: FieldValue | undefined): unknown => {
    if (value == null && dataType === "boolean") return false;
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) return null;
    if (set && Array.isArray(value)) {
      const items = value.map((item: JsonValue) =>
        apiName === "Line_Tax" && item && typeof item === "object" && "name" in item
          ? item.name
          : dataType === "multiselectpicklist" || apiName === "Header_Tax"
            ? item
            : referenceKey(item),
      );
      return [...new Set(items.map(canonicalJson))].sort();
    }
    if (["lookup", "ownerlookup", "multi_module_lookup"].includes(dataType))
      return referenceKey(
        value,
        dataType === "multi_module_lookup" || Boolean(field.lookup?.modules),
        rowCell,
      );
    if (dataType === "datetime" && typeof value === "string") {
      const time = Date.parse(value);
      const fraction = /\.(\d+)/.exec(value)?.[1]?.replace(/0+$/, "") ?? "";
      return Number.isFinite(time) ? [Math.floor(time / 1000), fraction] : value;
    }
    return value;
  };
  return key(given);
}

export const sameWriteValue = (
  field: Compared,
  left: FieldValue | undefined,
  right: FieldValue | undefined,
  rowCell = false,
): boolean => sameValue(writeKey(field, left, rowCell), writeKey(field, right, rowCell));

/** Equal for two values of a field that `sameWriteValue` finds equal. */
export const valueKey = (
  apiName: string,
  dataType: FieldDataType | undefined,
  value: unknown,
): string =>
  canonicalJson(writeKey({ apiName, dataType: dataType ?? "text" }, value as FieldValue));

/** Entering an amount without a percentage switches an existing discount to amount mode. */
export function withAmountDiscount<T extends RecordInput>(input: T): T {
  return Object.hasOwn(input, "Discount") && !Object.hasOwn(input, "Discount_Percentage")
    ? { ...input, Discount_Percentage: null }
    : input;
}

/** In percent mode only the percentage is entered. Amount mode has a zero default. */
export function sameDiscount(a: RecordInput, b: RecordInput): boolean {
  const percent = (value: RecordInput) => value.Discount_Percentage ?? null;
  return (
    sameValue(percent(a), percent(b)) &&
    (percent(a) !== null || sameValue(a.Discount ?? 0, b.Discount ?? 0))
  );
}

/**
 * Whether a discount is still what an editor saw. Of one who saw one half only, that half counts:
 * the other one is not taken from the present record, as that would hide a change of the mode.
 */
export function sameSeenDiscount(current: RecordInput, seen: RecordInput): boolean {
  const same = (name: (typeof DISCOUNT_FIELDS)[number], none: number | null) =>
    !Object.hasOwn(seen, name) || sameValue(current[name] ?? none, seen[name] ?? none);
  return DISCOUNT_FIELDS.every((name) => Object.hasOwn(seen, name))
    ? sameDiscount(current, seen)
    : same("Discount", 0) && same("Discount_Percentage", null);
}

const lineColumns = [
  ["Product_Name", "lookup"],
  ["Description", "text"],
  ["Quantity", "double"],
  ["List_Price", "currency"],
  ["Discount", "currency"],
  ["Discount_Percentage", "double"],
  ["Line_Tax", "text"],
  ["Price_Book_Name", "lookup"],
] as const;

/** The cells of a row that people enter; the others are worked out and are nobody's change. */
const enteredColumns = (field: FieldDefinition): readonly Compared[] =>
  field.subform
    ? subformColumns(field).filter((column) => !column.readOnly)
    : lineColumns.map(([apiName, dataType]) => ({ apiName, dataType }));

/** Equal for two rows that `differentRowCells` finds no difference in. */
export const rowKey = (field: FieldDefinition, row: SubformRow): string =>
  canonicalJson(
    enteredColumns(field).map((column) =>
      !field.subform && column.apiName === "Discount"
        ? row.Discount_Percentage == null && (row.Discount ?? 0)
        : writeKey(column, row[column.apiName], true),
    ),
  );

export function differentRowCells(
  field: FieldDefinition,
  left: SubformRow,
  right: SubformRow,
): readonly string[] {
  return enteredColumns(field).flatMap((column) => {
    const name = column.apiName;
    if (!field.subform && name === "Discount")
      return sameDiscount(left, right) ||
        left.Discount_Percentage != null ||
        right.Discount_Percentage != null
        ? []
        : [name];
    return sameWriteValue(column, left[name], right[name], true) ? [] : [name];
  });
}

/** What a write made of the fields it was given, by the same comparison. */
export function writtenValues(
  definitions: readonly FieldDefinition[],
  input: RecordInput,
  before: RecordInput,
  after: RecordInput,
): WrittenValues {
  const names = comparedNames(input);
  const keys = (field: FieldDefinition, values: RecordInput) =>
    new Map(
      subformRows(values[field.apiName]).map((row) => [row.id ?? "", rowKey(field, row)] as const),
    );
  return Object.fromEntries(
    definitions
      .filter(({ apiName }) => names.has(apiName))
      .map((field) => {
        const { apiName: name } = field;
        if (!holdsRows(field)) return [name, !sameWriteValue(field, before[name], after[name])];
        const [old, now] = [keys(field, before), keys(field, after)];
        const ids = [...new Set([...old.keys(), ...now.keys()])];
        return [name, ids.filter((id) => old.get(id) !== now.get(id))];
      }),
  );
}

/** Restricted lookup tokens carry a row's position on the wire, not its identity. */
function rebaseRestrictedCells(
  own: SubformRow,
  base?: SubformRow,
  latest?: SubformRow,
): SubformRow {
  if (!base || !latest || own === latest) return own;
  const token = (cell: unknown) =>
    cell && typeof cell === "object" && "id" in cell && isRestrictedId(cell.id) ? cell.id : null;
  const cells = Object.entries(own).flatMap(([key, value]) => {
    const next = latest[key];
    return next !== undefined && token(value) && token(value) === token(base[key]) && token(next)
      ? [[key, next] as const]
      : [];
  });
  return Object.assign({}, own, Object.fromEntries(cells));
}

export type RowChoice = "mine" | "current";

export type RowConflict = {
  id: string;
  mine?: SubformRow;
  current?: SubformRow;
  seen?: SubformRow;
};

export function mergeWriteRows(
  field: FieldDefinition,
  seen: FieldValue | undefined,
  mine: FieldValue,
  current: FieldValue | undefined,
  choose?: (id: string) => RowChoice | undefined,
): { rows: SubformRow[]; conflicts: RowConflict[] } {
  const before = new Map(subformRows(seen).map((row) => [row.id, row]));
  const after = new Map(subformRows(current).map((row) => [row.id, row]));
  const submitted = subformRows(mine);
  const ownIds = new Set(submitted.map((row) => row.id));
  const conflicts: RowConflict[] = [];
  const same = (a?: SubformRow, b?: SubformRow) =>
    a && b ? differentRowCells(field, a, b).length === 0 : a === b;
  const resolve = (id: string, own?: SubformRow): SubformRow[] => {
    const base = before.get(id);
    const latest = after.get(id);
    const sameAsBase = same(base, own);
    if (!sameAsBase && !same(base, latest) && !same(own, latest)) {
      conflicts.push({ id, mine: own, current: latest, seen: base });
      const chosen = choose?.(id) === "mine" ? own : latest;
      return chosen ? [rebaseRestrictedCells(chosen, base, latest)] : [];
    }
    const chosen = sameAsBase || same(own, latest) ? latest : own;
    return chosen ? [rebaseRestrictedCells(chosen, base, latest)] : [];
  };
  const rows = [
    ...submitted.flatMap((row) => (row.id ? resolve(row.id, row) : [row])),
    ...[...after].flatMap(([id]) => (id && !ownIds.has(id) ? resolve(id) : [])),
  ];
  return { rows, conflicts };
}
