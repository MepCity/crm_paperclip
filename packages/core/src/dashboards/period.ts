import {
  addDays,
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpanOf,
  shiftFiscalSpan,
} from "../format";
import type { DashboardPeriod } from "./types";

/** First and last calendar day of a period. */
export interface DayRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY_MS);

/** `count` whole months, starting `offset` months from the month of `today`. */
function months(today: string, offset: number, count: number): DayRange {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1 + offset;
  const day = (index: number) => new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
  return { from: day(month), to: addDays(day(month + count), -1) };
}

/**
 * The days of a period and of the one before it. Named periods are whole calendar periods;
 * weeks start on Monday, as in filters and reports. Quarters and years are fiscal ones.
 */
export function dashboardPeriodDays(
  period: DashboardPeriod,
  /** The current calendar day in the reader's time zone. */
  today: string,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): { current: DayRange; previous: DayRange } {
  const byMonths = (offset: number, count: number) => ({
    current: months(today, offset, count),
    previous: months(today, offset - count, count),
  });
  const byFiscal = (unit: "quarter" | "year", offset: number) => {
    const span = shiftFiscalSpan(fiscalYear, fiscalSpanOf(fiscalYear, unit, today), offset);
    const before = shiftFiscalSpan(fiscalYear, span, -1);
    return {
      current: { from: span.from, to: span.to },
      previous: { from: before.from, to: before.to },
    };
  };
  const byDays = (from: string, to: string) => {
    const length = daysBetween(from, to) + 1;
    return {
      current: { from, to },
      previous: { from: addDays(from, -length), to: addDays(from, -1) },
    };
  };
  if (typeof period === "object") return byDays(period.from, period.to);
  const monday = addDays(today, -((new Date(at(today)).getUTCDay() + 6) % 7));
  switch (period) {
    case "today":
      return byDays(today, today);
    case "yesterday":
      return byDays(addDays(today, -1), addDays(today, -1));
    case "this_week":
      return byDays(monday, addDays(monday, 6));
    case "previous_week":
      return byDays(addDays(monday, -7), addDays(monday, -1));
    case "this_month":
      return byMonths(0, 1);
    case "previous_month":
      return byMonths(-1, 1);
    case "last_3_months":
      return byMonths(-3, 3);
    case "this_quarter":
      return byFiscal("quarter", 0);
    case "previous_quarter":
      return byFiscal("quarter", -1);
    case "this_year":
      return byFiscal("year", 0);
    case "previous_year":
      return byFiscal("year", -1);
    case "last_7_days":
      return byDays(addDays(today, -6), today);
    case "last_30_days":
      return byDays(addDays(today, -29), today);
    case "last_90_days":
      return byDays(addDays(today, -89), today);
    case "last_365_days":
      return byDays(addDays(today, -364), today);
  }
}

/** First days of the months a range touches. */
export function monthsOf(range: DayRange): string[] {
  const list: string[] = [];
  for (let index = 0; index < 1200; index++) {
    const { from } = months(range.from, index, 1);
    if (from > range.to) break;
    list.push(from);
  }
  return list;
}
