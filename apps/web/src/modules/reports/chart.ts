import type { ReportChart, ReportMeasure } from "@crm/core/definitions";
import { recordCountModule } from "@crm/core/definitions/report-relations";
import type { FiscalYearSettings } from "@crm/core/format";
import { sumAmounts } from "@crm/core/records/decimal";
import { nextPeriodStart } from "./engine";
import type { ChartPoint, ReportGroupNode, ReportResult } from "./port";
import { countToShow } from "./report-count";

/** What decides which points a chart shows, for reports and for dashboards. */
export type ChartShape = Pick<ReportChart, "measure" | "order" | "limit"> & {
  grouping: ReportChart["grouping"] | null;
};
export type PrimaryGroupCounter = (keys: ReadonlySet<string | null>) => number;

export const amountOf = (
  measure: ReportMeasure,
  count: number,
  aggregates: readonly (number | null)[],
): number | null => (measure.function === "count" ? count : (aggregates[0] ?? null));

/** Sums of money stay free of binary noise such as 0.30000000000000004. */
export const rounded = (values: readonly number[]) => sumAmounts(values, 6);

const MAX_FILLED = 400;
/** Days, weeks or months without records belong on a time axis too. */
function fillGaps(
  points: readonly ChartPoint[],
  chart: ChartShape,
  fiscalYear: FiscalYearSettings | undefined,
): readonly ChartPoint[] {
  const unit = chart.grouping?.unit;
  const { function: method } = chart.measure;
  const dated = points.filter((point) => point.key !== null);
  if (!unit || chart.order !== "group" || dated.length < 2) return points;
  const known = new Map(dated.map((point) => [point.key as string, point]));
  const keys = [...known.keys()].sort();
  const last = keys.at(-1) as string;
  const filled: ChartPoint[] = [];
  for (let key = keys[0] as string; key <= last; key = nextPeriodStart(key, unit, fiscalYear)) {
    if (filled.length >= MAX_FILLED) return points;
    filled.push(
      known.get(key) ?? {
        key,
        value: key,
        count: 0,
        amount: method === "count" || method === "sum" || method === "unique" ? 0 : null,
      },
    );
  }
  if (chart.grouping?.direction === "desc") filled.reverse();
  return [...filled, ...points.filter((point) => point.key === null)];
}

function ordered(points: readonly ChartPoint[], order: ReportChart["order"]) {
  if (order === "group") return points;
  // Groups without a value come last in either direction; ties keep the order of the groups.
  return [...points].sort((a, b) => {
    if (a.amount === null || b.amount === null)
      return Number(a.amount === null) - Number(b.amount === null);
    return order === "value_desc" ? b.amount - a.amount : a.amount - b.amount;
  });
}

/** The groups of a computed report as the points of its chart, and what "first N" leaves out. */
export function chartPoints(
  groups: readonly ReportGroupNode[],
  chart: ChartShape,
  fiscalYear?: FiscalYearSettings,
  countPrimary?: PrimaryGroupCounter,
  summarizeRest?: (keys: ReadonlySet<string | null>) => number | null,
) {
  const all = ordered(
    fillGaps(
      groups.map((group) => {
        const count = countToShow(group);
        return {
          key: group.key,
          value: group.value,
          count,
          amount: amountOf(chart.measure, count, group.aggregates),
        };
      }),
      chart,
      fiscalYear,
    ),
    chart.order,
  );
  const points = chart.limit ? all.slice(0, chart.limit) : all;
  const hidden = all.slice(points.length);
  const primary = groups.some((group) => group.primaryCount !== undefined);
  const hiddenKeys = new Set(hidden.map(({ key }) => key));
  const distinct = hidden.length ? countPrimary?.(hiddenKeys) : undefined;
  const count = distinct ?? hidden.reduce((sum, point) => sum + point.count, 0);
  return {
    points,
    rest: hidden.length
      ? {
          groups: hidden.length,
          count,
          amount: summarizeRest
            ? summarizeRest(hiddenKeys)
            : chart.measure.function === "count"
              ? (distinct ?? (primary ? null : count))
              : chart.measure.function === "sum" && !primary
                ? rounded(hidden.map((point) => point.amount ?? 0))
                : null,
        }
      : null,
  };
}

/** A chart to begin with: the first grouping and summary of the report itself. */
export function suggestedChart(
  result: Pick<ReportResult, "grouping" | "aggregates">,
): Omit<ReportChart, "grouping"> & { grouping: ReportChart["grouping"] | null } {
  const [first] = result.grouping;
  const summary = result.aggregates.find(
    ({ field, function: method }) => method !== "unique" || recordCountModule(field.apiName),
  );
  return {
    type: "column",
    measure: summary
      ? { function: summary.function, field: summary.field.apiName }
      : { function: "count" },
    grouping: first
      ? {
          field: first.field.apiName,
          direction: "asc",
          ...(first.unit ? { unit: first.unit } : {}),
        }
      : null,
    order: "group",
    limit: null,
  };
}
