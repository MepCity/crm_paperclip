import { AppError, errorText, RecordChangedError, ValidationError } from "../../errors";
import {
  type FieldDefinition,
  type FieldValue,
  isCalculated,
  type RecordInput,
  type RecordWriteOptions,
} from "../contract";
import { type SubformRow, subformRows } from "../subform";
import {
  DISCOUNT_FIELDS,
  holdsRows,
  mergeWriteRows,
  sameDiscount,
  sameWriteValue,
  withAmountDiscount,
} from "../write-conflict";

export function assertUnmodified(
  value: FieldValue | undefined,
  condition: RecordWriteOptions["unmodifiedSince"],
) {
  if (!condition || typeof value !== "string") return;
  const { seconds, fraction } = condition;
  const storedSeconds = Math.floor(Date.parse(value) / 1000);
  const storedFraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  if (
    storedSeconds > seconds ||
    (storedSeconds === seconds &&
      storedFraction.slice(0, fraction.length).padEnd(fraction.length, "0") > fraction)
  )
    throw new AppError("already_modified", "The record has already been modified.");
}

function checkedRows(name: string, value: FieldValue): readonly SubformRow[] {
  if (value === null) return [];
  const rows = subformRows(value);
  const ids = new Set<string>();
  if (!Array.isArray(value) || rows.length !== value.length)
    throw new ValidationError({
      [name]: [errorText("concurrentRowsRequired", "Send a list of rows.")],
    });
  for (const { id } of rows) {
    if (id === undefined) continue;
    if (typeof id !== "string" || !id || ids.has(id))
      throw new ValidationError({
        [name]: [errorText("concurrentRowIdRepeated", "Send each row ID once.")],
      });
    ids.add(id);
  }
  return rows;
}

export function patchWriteRows(
  { apiName: name, productLines }: FieldDefinition,
  value: FieldValue,
  current: FieldValue | undefined,
) {
  if (value === null) return null;
  const stored = new Map(subformRows(current).map((row) => [row.id, row]));
  return checkedRows(name, value).flatMap(({ _delete, ...row }) => {
    const previous = row.id ? stored.get(row.id) : undefined;
    if (row.id && !previous)
      throw new ValidationError({
        [name]: [errorText("concurrentRowIdUnknown", "Unknown row ID.")],
      });
    if (_delete === undefined) {
      const changes = productLines ? withAmountDiscount(row) : row;
      return [{ ...previous, ...changes }];
    }
    if (_delete !== null || !previous || Object.keys(row).length !== 1)
      throw new ValidationError({
        [name]: [
          errorText(
            "concurrentRowDeleteInvalid",
            "To delete a row, send its ID and _delete as null.",
          ),
        ],
      });
    return [];
  });
}

/** A retired or omitted column is not part of the replacement sent by an editor. */
export function keepUnshownCells(
  definitions: readonly FieldDefinition[],
  entered: RecordInput,
  shown: RecordInput,
  stored: RecordInput,
): RecordInput {
  const fields = { ...entered };
  for (const field of definitions) {
    const name = field.apiName;
    if (!field.subform || !Array.isArray(entered[name])) continue;
    const raw = new Map(subformRows(stored[name]).map((row) => [row.id, row]));
    const visible = new Map(subformRows(shown[name]).map((row) => [row.id, row]));
    fields[name] = subformRows(entered[name]).map((row) => {
      const before = raw.get(row.id);
      const view = visible.get(row.id);
      if (!before || !view) return row;
      const omitted = Object.entries(before).filter(
        ([key]) => !Object.hasOwn(view, key) && !Object.hasOwn(row, key),
      );
      return Object.assign({}, Object.fromEntries(omitted), row);
    });
  }
  return fields;
}

const pick = (values: RecordInput): RecordInput =>
  Object.fromEntries(
    DISCOUNT_FIELDS.flatMap((name) => (Object.hasOwn(values, name) ? [[name, values[name]]] : [])),
  ) as RecordInput;

export function guardedWrite(
  definitions: readonly FieldDefinition[],
  input: RecordInput,
  current: RecordInput,
  options: RecordWriteOptions,
): RecordInput {
  const { seen, patchRows } = options;
  const proposed: Record<string, FieldValue> = { ...input };
  const conflicts: Record<string, FieldValue> = Object.create(null);
  const saw = (name: string) => seen !== undefined && Object.hasOwn(seen, name);
  // Whoever sends one half of a discount changes it as a whole.
  const discount =
    definitions.some((field) => field.productLines) &&
    DISCOUNT_FIELDS.some((name) => Object.hasOwn(input, name)) &&
    DISCOUNT_FIELDS.some(saw);
  if (discount) {
    if (
      !sameDiscount(current, { ...pick(current), ...pick(seen ?? {}) }) &&
      !sameDiscount(current, { ...pick(current), ...pick(withAmountDiscount(input)) })
    )
      for (const name of DISCOUNT_FIELDS)
        if (Object.hasOwn(current, name)) conflicts[name] = current[name] ?? null;
  }
  for (const field of definitions) {
    const name = field.apiName;
    const value = input[name];
    if (value === undefined) continue;
    if (holdsRows(field)) {
      if (patchRows) proposed[name] = patchWriteRows(field, value, current[name]);
      if (!seen || !saw(name)) continue;
      checkedRows(name, value);
      const merged = mergeWriteRows(field, seen[name], value, current[name]);
      if (merged.conflicts.length) conflicts[name] = current[name] ?? null;
      else proposed[name] = merged.rows;
    } else if (
      seen &&
      saw(name) &&
      // Nobody enters what is worked out; the checks below say what becomes of it.
      !isCalculated(field) &&
      !(discount && DISCOUNT_FIELDS.some((key) => key === name))
    ) {
      const latest = current[name] ?? null;
      if (!sameWriteValue(field, latest, seen[name]) && !sameWriteValue(field, latest, value))
        conflicts[name] = latest;
    }
  }
  if (Object.keys(conflicts).length)
    throw new RecordChangedError(
      structuredClone(conflicts),
      typeof current.Modified_By === "string" ? current.Modified_By : undefined,
      typeof current.Modified_Time === "string" ? current.Modified_Time : undefined,
    );
  return seen && definitions.some((field) => field.productLines)
    ? withAmountDiscount(proposed)
    : proposed;
}
