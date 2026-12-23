import type { ReportDateUnit } from "@crm/core/definitions";
import { addDays, type FiscalYearSettings } from "@crm/core/format";
import { nextPeriodStart, periodStart } from "@/modules/reports/engine";

/** What a period was expected to be, judged by the periods before it. */
export interface ExpectedBand {
  low: number;
  high: number;
  flag: "high" | "low" | null;
}
/** A period is compared with up to six before it, and with none when fewer than three have a value. */
export const HISTORY_PERIODS = 6;
const NEEDED_PERIODS = 3;
/** Very even periods would make every small change unusual. */
const SMALLEST_SHARE = 0.1;

/** First day of the period that lies `count` periods before the one starting on `start`. */
export function periodsBefore(
  start: string,
  unit: ReportDateUnit,
  count: number,
  fiscalYear?: FiscalYearSettings,
): string {
  let day = start;
  for (let index = 0; index < count; index++) day = periodStart(addDays(day, -1), unit, fiscalYear);
  return day;
}

/**
 * Average of the periods before, two standard deviations to each side. An unusual period stays in
 * the history of the later ones, so a lasting change becomes the new normal by itself.
 */
export function expectedBands(
  periods: readonly { key: string; amount: number | null }[],
  options: {
    unit: ReportDateUnit;
    /** The last day that is counted: today, or the end of the shown days. */
    end: string;
    /** Counts and sums only grow while a period runs; an average can move either way. */
    adds: boolean;
    /** Counts cannot fall below zero. */
    floor: number | null;
    fiscalYear?: FiscalYearSettings | undefined;
  },
): (ExpectedBand | null)[] {
  return periods.map(({ key, amount }, index) => {
    const before = periods
      .slice(Math.max(0, index - HISTORY_PERIODS), index)
      .flatMap((period) => (period.amount === null ? [] : [period.amount]));
    // A period that has not begun has no expectation yet.
    if (before.length < NEEDED_PERIODS || key > options.end) return null;
    const mean = before.reduce((sum, value) => sum + value, 0) / before.length;
    const variance = before.reduce((sum, value) => sum + (value - mean) ** 2, 0) / before.length;
    const spread = Math.max(2 * Math.sqrt(variance), Math.abs(mean) * SMALLEST_SHARE);
    const low = Math.max(options.floor ?? Number.NEGATIVE_INFINITY, mean - spread);
    const high = mean + spread;
    const complete =
      addDays(nextPeriodStart(key, options.unit, options.fiscalYear), -1) <= options.end;
    const flag =
      amount === null
        ? null
        : amount > high && (complete || options.adds)
          ? "high"
          : amount < low && complete
            ? "low"
            : null;
    return { low, high, flag };
  });
}
