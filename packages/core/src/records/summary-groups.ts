import { zonedDay } from "../format";
import type { FieldDefinition, FieldValue, SummaryAggregate, SummaryInterval } from "./contract";
import { averageAmount, roundAmount, sumAmounts } from "./decimal";

export const SUMMARY_INTERVALS = ["day", "week", "month", "quarter", "year"] as const;
export const SUMMARY_AGGREGATES = ["sum", "avg", "min", "max"] as const;
const DATE_TYPES: readonly string[] = ["date", "datetime"];
const PLAIN_TYPES: readonly string[] = ["picklist", "ownerlookup", "boolean"];

export const isSummaryDate = (field: Pick<FieldDefinition, "dataType">) =>
  DATE_TYPES.includes(field.dataType);
export const canSummarizeBy = (field: Pick<FieldDefinition, "dataType">) =>
  isSummaryDate(field) || PLAIN_TYPES.includes(field.dataType);
export const canSummarizeAmount = (field: Pick<FieldDefinition, "dataType">) =>
  ["currency", "integer", "double"].includes(field.dataType);

/** First day of the period, so that keys also sort by time. Weeks start on Monday. */
function periodStart(day: string, interval: SummaryInterval): string {
  const [year = "", month = ""] = day.split("-");
  if (interval === "year") return `${year}-01-01`;
  if (interval === "month") return `${year}-${month}-01`;
  if (interval === "quarter")
    return `${year}-${String(Math.floor((Number(month) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
  if (interval === "week") {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  return day;
}

/** The group a stored value falls in; null for a record without a value. */
export function summaryGroupKey(
  field: Pick<FieldDefinition, "dataType">,
  value: FieldValue | undefined,
  interval: SummaryInterval,
  timeZone: string,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isSummaryDate(field)) return String(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return periodStart(text, interval);
  const time = Date.parse(text);
  return Number.isFinite(time) ? periodStart(zonedDay(time, timeZone), interval) : null;
}

const PLACES = 2;
/** Null when no record has a value and the function needs one; a sum of nothing is zero. */
export function summaryAmount(
  amounts: readonly number[],
  aggregate: SummaryAggregate,
): number | null {
  if (aggregate === "sum") return sumAmounts(amounts, PLACES);
  if (amounts.length === 0) return null;
  if (aggregate === "avg") return averageAmount(amounts, PLACES);
  const least = aggregate === "min";
  return roundAmount(
    amounts.reduce((a, b) => (least ? Math.min(a, b) : Math.max(a, b))),
    PLACES,
  );
}
