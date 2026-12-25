import type {
  DashboardComponent,
  DashboardElapsed,
  DashboardMeasure,
  DashboardOrder,
} from "@crm/core/dashboards/types";
import type { ReportDateUnit, ReportGroup } from "@crm/core/definitions";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalIndex,
  fiscalSpanOf,
} from "@crm/core/format";
import { amountOf, chartPoints, type PrimaryGroupCounter } from "@/modules/reports/chart";
import type { ReportGroupNode } from "@/modules/reports/port";
import { countToShow } from "@/modules/reports/report-count";
import type { CohortColumn, CohortRow } from "./port";

/** Whole periods from the one starting on `from` to the one starting on `to`. */
export function periodsBetween(
  from: string,
  to: string,
  unit: ReportDateUnit,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): number {
  if (unit === "day" || unit === "week" || unit === "fiscal_week")
    return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000 / (unit === "day" ? 1 : 7));
  if (unit === "calendar_year") return Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (unit === "calendar_quarter") return periodsBetween(from, to, "quarter", CALENDAR_FISCAL_YEAR);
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
    /** Two dates by the same period stay calendar periods, as in a heat map. */
    calendar?: boolean;
    fiscalYear?: FiscalYearSettings | undefined;
    countPrimary?: PrimaryGroupCounter | undefined;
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
    !spec.calendar && grouping.unit !== undefined && grouping.unit === breakdown.unit
      ? grouping.unit
      : null;
  const { points, rest } = chartPoints(rows, spec, spec.fiscalYear, spec.countPrimary);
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
        (elapsed && point.key === null ? [] : (nodes.get(point.key) ?? [])).map((cell) => {
          const key =
            elapsed && cell.key !== null
              ? String(offsetOf(point.key as string, cell.key))
              : cell.key;
          const count = countToShow(cell);
          return [key, { key: cell.key, count, amount: amountOf(measure, count, cell.aggregates) }];
        }),
      );
      return { ...point, cells: shown.map((column) => cells.get(column.key) ?? null) };
    }),
    totals: elapsed
      ? null
      : across
          .slice(0, MAX_COLUMNS)
          .map((node) => amountOf(measure, countToShow(node), node.aggregates)),
    hiddenColumns: columns.length - shown.length,
    rest,
  };
}

type Nodes = readonly ReportGroupNode[];
/** Rows by how long their records took. A record outside the shown durations only has its row. */
export function durationTable(
  groups: {
    /** Rows of the table, in order: the groups of every record one of the numbers counts. */
    every: Nodes;
    /** By row and duration: the number itself, then the one it is set against. */
    cells: readonly Nodes[];
    /** The same by duration alone. */
    across: readonly Nodes[];
    /** By row: the further measures. */
    metrics: readonly Nodes[];
  },
  spec: Pick<DashboardComponent, "measure" | "against" | "metrics" | "order" | "limit"> & {
    grouping: ReportGroup;
    elapsed: DashboardElapsed;
    fiscalYear?: FiscalYearSettings | undefined;
    countPrimary?: PrimaryGroupCounter | undefined;
  },
) {
  const { measure, against, metrics = [], elapsed } = spec;
  const byKey = (nodes: Nodes | undefined) => new Map(nodes?.map((node) => [node.key, node]));
  const amount = (of: DashboardMeasure, node: ReportGroupNode | undefined) =>
    node
      ? amountOf(of, countToShow(node), node.aggregates)
      : of.function === "count" || of.function === "sum"
        ? 0
        : null;
  const [first, second] = groups.cells.map(byKey);
  const extra = groups.metrics.map(byKey);
  const { points, rest } = chartPoints(
    // Ordered by the number of the row, but listed even when that number counts nothing there.
    groups.every.map(({ primaryCount, ...node }) => {
      const own = first?.get(node.key);
      return {
        ...node,
        count: own?.count ?? 0,
        ...(primaryCount === undefined ? {} : { primaryCount: countToShow(own) }),
        aggregates: own?.aggregates ?? [],
      };
    }),
    spec,
    spec.fiscalYear,
    spec.countPrimary,
  );
  const columns: CohortColumn[] = Array.from(
    { length: elapsed.last - elapsed.first + 1 },
    (_, index) => {
      const duration = elapsed.first + index;
      return { key: String(duration), value: duration, duration };
    },
  );
  const rows = points.map((point): CohortRow => {
    const inner = byKey(first?.get(point.key)?.groups);
    const other = byKey(second?.get(point.key)?.groups);
    return {
      ...point,
      cells: columns.map(({ key }) => {
        const own = inner.get(key);
        const compared = other.get(key);
        if (!own && !compared) return null;
        return {
          key,
          count: countToShow(own),
          amount: amount(measure, own),
          ...(against ? { against: amount(against.measure, compared) } : {}),
        };
      }),
      ...(against ? { against: amount(against.measure, second?.get(point.key)) } : {}),
      metrics: metrics.map((metric, index) => amount(metric.measure, extra[index]?.get(point.key))),
    };
  });
  const totals = byKey(groups.across[0]);
  return {
    elapsed: elapsed.unit,
    columns,
    rows,
    totals: columns.map(({ key }) => amount(measure, totals.get(key))),
    hiddenColumns: 0,
    unplaced: countToShow(totals.get(null)),
    rest,
  };
}
