import type { ModuleMetadata, RecordInput, RecordWriteOptions } from "@crm/core/records";
import { isJsonObject, MAX_SUBFORM_ROWS } from "@crm/core/records";
import { MAX_LINE_ITEMS } from "@crm/core/records/line-items";
import { PRODUCT_LINE_FIELDS } from "@crm/core/records/write-conflict";
import { invalid } from "./codec";

const HEADER = "If-Unmodified-Since";
const isoDate =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/;
const httpDate =
  /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT|(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} GMT|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})$/;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function unmodifiedSince(
  headers?: Pick<Headers, "get">,
): RecordWriteOptions["unmodifiedSince"] {
  const source = headers?.get(HEADER);
  if (source == null) return undefined;
  const value = source.trim();
  const iso = isoDate.exec(value);
  if (iso) {
    const [, date, hour, minute, second = "00", fraction = "", offset = "Z"] = iso;
    const midnight = new Date(`${date}T00:00:00Z`);
    const zone = offset.length === 3 ? `${offset}:00` : offset;
    const instant = Date.parse(`${date}T${hour}:${minute}:${second}${zone}`);
    if (
      !Number.isFinite(instant) ||
      !Number.isFinite(midnight.getTime()) ||
      midnight.toISOString().slice(0, 10) !== date ||
      Number(hour) > 23
    )
      invalid(HEADER);
    return { seconds: instant / 1000, fraction };
  }
  if (!httpDate.test(value)) invalid(HEADER);
  const time = Date.parse(value.endsWith("GMT") ? value : `${value} GMT`);
  if (!Number.isFinite(time)) invalid(HEADER);
  const date = new Date(time);
  const day = value.match(/(?:\b(\d\d)[ -][A-Z][a-z]{2}\b|\b[A-Z][a-z]{2} +(\d{1,2})\b)/);
  if (
    !value.includes(months[date.getUTCMonth()] ?? "") ||
    Number(day?.[1] ?? day?.[2]) !== date.getUTCDate()
  )
    invalid(HEADER);
  return { seconds: time / 1000, fraction: "" };
}

/** A snapshot is compared to the read projection. Only its structure has to fit today's schema. */
export function decodeSeen(
  value: unknown,
  input: RecordInput,
  metadata: ModuleMetadata,
): RecordInput {
  if (
    !isJsonObject(value) ||
    Object.keys(value).length !== Object.keys(input).length ||
    Object.keys(input).some((name) => !Object.hasOwn(value, name))
  )
    invalid("seen");

  for (const { apiName, subform } of metadata.fields) {
    const entry = value[apiName];
    if (entry == null) continue;
    const maxRows = PRODUCT_LINE_FIELDS.has(apiName)
      ? MAX_LINE_ITEMS
      : subform
        ? MAX_SUBFORM_ROWS
        : 0;
    if (!maxRows) continue;
    if (!Array.isArray(entry) || entry.length > maxRows) invalid("seen");
    const ids = new Set<string>();
    for (const row of entry) {
      if (!isJsonObject(row) || typeof row.id !== "string" || !row.id || ids.has(row.id))
        invalid("seen");
      ids.add(row.id);
    }
  }
  return value;
}
