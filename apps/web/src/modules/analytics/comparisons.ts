import type { DashboardMeasure, DashboardOrder } from "@crm/core/dashboards/types";
import type { ReportDateUnit, ReportGroup } from "@crm/core/definitions";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalIndex,
  fiscalSpanOf,
} from "@crm/core/format";
import { amountOf, chartPoints, rounded } from "@/modules/reports/chart";
import { nextPeriodStart, periodStart } from "@/modules/reports/engine";
import type { ChartPoint, ReportGroupNode } from "@/modules/reports/port";
import { expectedBands } from "./anomaly";
import type { CohortColumn, CohortRow } from "./port";

const MAX_PERIODS = 400;
/** The shown periods up to today with what the periods before them made likely. */
export function anomalyPoints(
  history: readonly ReportGroupNode[],
  shown: readonly ReportGroupNode[],
  {
    measure,
    unit,
    start,
    end,
    fiscalYear,
  }: {
    measure: DashboardMeasure;
    unit: ReportDateUnit;
    /** First shown period; null shows them all. */
    start: string | null;
    end: string;
    fiscalYear?: FiscalYearSettings | undefined;
  },
) {
  const adds = measure.function === "count" || measure.function === "sum";
  const point = ({ key, value, count, aggregates }: ReportGroupNode): ChartPoint => ({
    key,
    value,
    count,
    amount: amountOf(measure, count, aggregates),
  });
  const known = new Map(
    [...history, ...shown].flatMap((node) =>
      node.key === null ? [] : [[node.key, point(node)] as const],
    ),
  );
  const periods: (ChartPoint & { key: string })[] = [];
  const keys = [...known.keys()].sort();
  if (keys.length) {
    const latest = [keys.at(-1) as string, periodStart(end, unit, fiscalYear)].sort()[1] as string;
    // Nothing since then is news too, so the axis goes on to the last counted day.
    for (let key = keys[0] as string; key <= latest; key = nextPeriodStart(key, unit, fiscalYear))
      periods.push({
        ...(known.get(key) ?? { value: key, count: 0, amount: adds ? 0 : null }),
        key,
      });
  }
  const bands = expectedBands(periods, {
    unit,
    end,
    fiscalYear,
    adds,
    floor: measure.function === "count" ? 0 : null,
  });
  const begin = start === null ? 0 : periods.findIndex((period) => period.key >= start);
  const from = begin < 0 ? periods.length : begin;
  const cut = Math.max(from, periods.length - MAX_PERIODS);
  const undated = shown.filter((node) => node.key === null).map(point);
  const hidden = periods.slice(from, cut);
  return {
    points: [...periods.slice(cut), ...undated],
    bands: [...bands.slice(cut), ...undated.map(() => null)],
    rest: hidden.length
      ? {
          groups: hidden.length,
          count: hidden.reduce((sum, period) => sum + period.count, 0),
          amount: adds ? rounded(hidden.map((period) => period.amount ?? 0)) : null,
        }
      : null,
  };
}

/** Whole periods from the one starting on `from` to the one starting on `to`. */
export function periodsBetween(
  from: string,
  to: string,
  unit: ReportDateUnit,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): number {
  if (unit === "day" || unit === "week")
    return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000 / (unit === "week" ? 7 : 1));
  const index = (day: string) =>
    unit === "month"
      ? Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
      : fiscalIndex(fiscalYear, fiscalSpanOf(fiscalYear, unit, day));
  return index(to) - index(from);
}

const MAX_COLUMNS = 60;
/**
 * Rows by columns. Two dates grouped by the same period make the classic cohort: the columns
 * count the periods since the one of the row.
 */
export function cohortTable(
  rows: readonly ReportGroupNode[],
  /** The same records by column alone: their order, and totals over every row. */
  across: readonly ReportGroupNode[],
  spec: {
    measure: DashboardMeasure;
    order: DashboardOrder;
    limit: number | null;
    grouping: ReportGroup;
    breakdown: ReportGroup;
    fiscalYear?: FiscalYearSettings | undefined;
  },
): {
  elapsed: ReportDateUnit | null;
  columns: CohortColumn[];
  rows: CohortRow[];
  totals: (number | null)[] | null;
  hiddenColumns: number;
  rest: ReturnType<typeof chartPoints>["rest"];
} {
  const { measure, grouping, breakdown } = spec;
  const elapsed =
    grouping.unit !== undefined && grouping.unit === breakdown.unit ? grouping.unit : null;
  const { points, rest } = chartPoints(rows, spec, spec.fiscalYear);
  const nodes = new Map(rows.map((node) => [node.key, node.groups]));
  const offsetOf = (row: string, column: string) =>
    periodsBetween(row, column, elapsed as ReportDateUnit, spec.fiscalYear);

  let columns: CohortColumn[];
  if (elapsed) {
    const offsets = new Set<number>();
    let undated = false;
    for (const { key } of points)
      for (const cell of (key !== null && nodes.get(key)) || [])
        if (cell.key === null) undated = true;
        else offsets.add(offsetOf(key as string, cell.key));
    const sorted = [...offsets].sort((a, b) => a - b);
    if (breakdown.direction === "desc") sorted.reverse();
    columns = [
      ...sorted.map((offset) => ({ key: String(offset), value: null, offset })),
      ...(undated ? [{ key: null, value: null }] : []),
    ];
  } else columns = across.map(({ key, value }) => ({ key, value }));
  const shown = columns.slice(0, MAX_COLUMNS);
  return {
    elapsed,
    columns: shown,
    rows: points.map((point) => {
      const cells = new Map(
        // Without a date of its own a row has no periods to count; its total still stands.
        (elapsed && point.key === null ? [] : (nodes.get(point.key) ?? [])).map((cell) => [
          elapsed && cell.key !== null ? String(offsetOf(point.key as string, cell.key)) : cell.key,
          {
            key: cell.key,
            count: cell.count,
            amount: amountOf(measure, cell.count, cell.aggregates),
          },
        ]),
      );
      return { ...point, cells: shown.map((column) => cells.get(column.key) ?? null) };
    }),
    totals: elapsed
      ? null
      : across.slice(0, MAX_COLUMNS).map((node) => amountOf(measure, node.count, node.aggregates)),
    hiddenColumns: columns.length - shown.length,
    rest,
  };
}
