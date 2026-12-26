import { AppError, errorText, RecordChangedError, ValidationError } from "../../errors";
import type { FieldDefinition, FieldValue, RecordInput, RecordWriteOptions } from "../contract";
import { type SubformRow, subformRows } from "../subform";
import {
  DISCOUNT_FIELDS,
  mergeWriteRows,
  PRODUCT_LINE_FIELDS,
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

export function patchWriteRows(name: string, value: FieldValue, current: FieldValue | undefined) {
  if (value === null) return null;
  const stored = new Map(subformRows(current).map((row) => [row.id, row]));
  return checkedRows(name, value).flatMap(({ _delete, ...row }) => {
    const previous = row.id ? stored.get(row.id) : undefined;
    if (row.id && !previous)
      throw new ValidationError({
        [name]: [errorText("concurrentRowIdUnknown", "Unknown row ID.")],
      });
    if (_delete === undefined) {
      const changes = PRODUCT_LINE_FIELDS.has(name) ? withAmountDiscount(row) : row;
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

export function guardedWrite(
  definitions: readonly FieldDefinition[],
  input: RecordInput,
  current: RecordInput,
  options: RecordWriteOptions,
): RecordInput {
  const { seen, patchRows } = options;
  if (
    seen &&
    (Object.keys(seen).length !== Object.keys(input).length ||
      Object.keys(input).some((name) => !Object.hasOwn(seen, name)))
  )
    throw new ValidationError({
      seen: [errorText("concurrentSeenFields", "Send a seen value for every field being updated.")],
    });
  const proposed: Record<string, FieldValue> = { ...input };
  const conflicts: Record<string, FieldValue> = Object.create(null);
  const document = definitions.some((field) => PRODUCT_LINE_FIELDS.has(field.apiName));
  const discount = document && seen && DISCOUNT_FIELDS.every((name) => Object.hasOwn(input, name));
  if (discount && !sameDiscount(current, seen) && !sameDiscount(current, input))
    for (const name of DISCOUNT_FIELDS)
      if (Object.hasOwn(current, name)) conflicts[name] = current[name] ?? null;
  for (const field of definitions) {
    const name = field.apiName;
    const value = input[name];
    if (value === undefined) continue;
    if (field.subform || PRODUCT_LINE_FIELDS.has(name)) {
      if (patchRows) proposed[name] = patchWriteRows(name, value, current[name]);
      if (!seen) continue;
      checkedRows(name, value);
      const merged = mergeWriteRows(field, seen[name], value, current[name]);
      if (merged.conflicts.length) conflicts[name] = current[name] ?? null;
      else proposed[name] = merged.rows;
    } else if (seen && !(discount && DISCOUNT_FIELDS.some((key) => key === name))) {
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
  return document && seen ? withAmountDiscount(proposed) : proposed;
}
