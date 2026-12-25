import type { DashboardMeasure } from "@crm/core/dashboards/types";
import type { ReportDateUnit } from "@crm/core/definitions";
import { addDays, type FiscalYearSettings } from "@crm/core/format";
import { amountOf, type PrimaryGroupCounter, rounded } from "@/modules/reports/chart";
import { nextPeriodStart, periodStart } from "@/modules/reports/engine";
import type { ChartPoint, ReportGroupNode } from "@/modules/reports/port";
import { countToShow } from "@/modules/reports/report-count";
import { expectedBands } from "./anomaly";

const MAX_PERIODS = 400;
const point = (measure: DashboardMeasure, node: ReportGroupNode): ChartPoint => {
  const count = countToShow(node);
  return {
    key: node.key,
    value: node.value,
    count,
    amount: amountOf(measure, count, node.aggregates),
  };
};
export const adds = (measure: DashboardMeasure) =>
  measure.function === "count" || measure.function === "sum";
/** What a group without records is worth: nothing for sums, unknown for averages. */
export const emptyAmount = (measure: DashboardMeasure) => (adds(measure) ? 0 : null);
export const toPoints = (measure: DashboardMeasure, nodes: readonly ReportGroupNode[]) =>
  nodes.map((node) => point(measure, node));

const divided = (above: number | null, below: number | null) =>
  above === null || !below ? null : Number((above / below).toFixed(4));
/** One measure per period divided by another; a period without the second one has no ratio. */
export function ratioPoints(
  above: readonly ChartPoint[],
  below: readonly ChartPoint[],
  empty: { above: number | null; below: number | null },
): ChartPoint[] {
  const first = new Map(above.map((item) => [item.key, item]));
  const second = new Map(below.map((item) => [item.key, item]));
  return [...new Set([...first.keys(), ...second.keys()])].map((key) => {
    const over = first.get(key);
    const under = second.get(key);
    return {
      key,
      value: over?.value ?? under?.value ?? null,
      count: over?.count ?? 0,
      amount: divided(over ? over.amount : empty.above, under ? under.amount : empty.below),
    };
  });
}
export { divided };

/** The shown periods up to today with what the periods before them made likely. */
export function anomalyPoints(
  history: readonly ChartPoint[],
  shown: readonly ChartPoint[],
  {
    unit,
    start,
    end,
    empty,
    grows,
    floor,
    fiscalYear,
    countPrimary,
    countMeasure = false,
  }: {
    unit: ReportDateUnit;
    /** First shown period; null shows them all. */
    start: string | null;
    end: string;
    /** Amount of a period without records. */
    empty: number | null;
    /** Counts and sums only grow while a period runs. */
    grows: boolean;
    floor: number | null;
    fiscalYear?: FiscalYearSettings | undefined;
    countPrimary?: PrimaryGroupCounter | undefined;
    countMeasure?: boolean;
  },
) {
  const known = new Map(
    [...history, ...shown].flatMap((item) =>
      item.key === null ? [] : [[item.key, item] as const],
    ),
  );
  const periods: (ChartPoint & { key: string })[] = [];
  const keys = [...known.keys()].sort();
  if (keys.length) {
    const latest = [keys.at(-1) as string, periodStart(end, unit, fiscalYear)].sort()[1] as string;
    // Nothing since then is news too, so the axis goes on to the last counted day.
    for (let key = keys[0] as string; key <= latest; key = nextPeriodStart(key, unit, fiscalYear))
      periods.push({ ...(known.get(key) ?? { value: key, count: 0, amount: empty }), key });
  }
  const bands = expectedBands(periods, { unit, end, adds: grows, floor, fiscalYear });
  const begin = start === null ? 0 : periods.findIndex((period) => period.key >= start);
  const from = begin < 0 ? periods.length : begin;
  const cut = Math.max(from, periods.length - MAX_PERIODS);
  const undated = shown.filter((item) => item.key === null);
  const hidden = periods.slice(from, cut);
  const distinct = hidden.length
    ? countPrimary?.(new Set(hidden.map(({ key }) => key)))
    : undefined;
  return {
    points: [...periods.slice(cut), ...undated] as ChartPoint[],
    bands: [...bands.slice(cut), ...undated.map(() => null)],
    rest: hidden.length
      ? {
          groups: hidden.length,
          count: distinct ?? hidden.reduce((sum, period) => sum + period.count, 0),
          amount: grows
            ? ((countMeasure ? distinct : undefined) ??
              rounded(hidden.map((period) => period.amount ?? 0)))
            : null,
        }
      : null,
  };
}

/** The middle of a period stays in the period that takes its place when the fiscal year changes. */
export function storedDay(
  day: string,
  unit: ReportDateUnit,
  fiscalYear: FiscalYearSettings | undefined,
) {
  const start = periodStart(day, unit, fiscalYear);
  if (unit !== "quarter" && unit !== "year") return start;
  const days = (Date.parse(nextPeriodStart(start, unit, fiscalYear)) - Date.parse(start)) / 864e5;
  return addDays(start, Math.floor(days / 2));
}
