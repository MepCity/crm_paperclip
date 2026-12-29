import type {
  DashboardComponent,
  DashboardComponentType,
  DashboardPeriod,
} from "@crm/core/dashboards/types";
import type {
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  SummaryAggregate,
  SummaryInterval,
} from "@crm/core/records";
import { sumAmounts } from "@crm/core/records/decimal";
import type { useRecordSummary } from "@/lib/api/client/hooks";
import type { ComponentResult, DashboardPoint } from "@/modules/analytics/port";

type Ready = Extract<ComponentResult, { state: "ready" }>;

/** What the drawing of the dashboards needs to show the groups of a record summary. */
export function summaryChart({
  id,
  label,
  type,
  group,
  unit = null,
  measure = { function: "count", field: null },
  aggregate,
  groups,
  failed,
  dateField = "",
  period = null,
  range = null,
  ownerNames,
  currency = null,
}: {
  id: ModuleApiName;
  label: string;
  type: DashboardComponentType;
  group: FieldDefinition;
  unit?: SummaryInterval | null;
  measure?: Ready["measure"];
  aggregate?: SummaryAggregate | undefined;
  /** Undefined while they are read. */
  groups: ReturnType<typeof useRecordSummary>["data"];
  failed: boolean;
  dateField?: string;
  period?: DashboardPeriod | null;
  range?: Ready["range"];
  ownerNames: Readonly<Record<string, string>>;
  currency?: string | null;
}): { component: DashboardComponent; result: ComponentResult | undefined; count: number } {
  const points = (groups ?? [])
    // An option without records has nothing to draw.
    .filter((item) => item.count > 0)
    .map(
      (item): DashboardPoint => ({
        key: item.value,
        value: (group.dataType === "boolean" && item.value !== null
          ? item.value === "true"
          : item.value) as FieldValue,
        count: item.count,
        amount: measure.field ? item.sum : item.count,
      }),
    );
  const count = points.reduce((total, point) => total + point.count, 0);
  const result: ComponentResult | undefined = failed
    ? { id, state: "unavailable", reason: "failed" }
    : groups && {
        id,
        state: "ready",
        module: id,
        measure,
        grouping: { field: group, unit },
        points,
        count,
        amount: totalAmount(points, aggregate),
        rest: null,
        previous: null,
        currency,
        range,
        ownerNames,
      };
  const component: DashboardComponent = {
    id,
    type,
    title: label,
    module: id,
    criteria: null,
    measure: { function: "count" },
    dateField,
    reportId: null,
    grouping: null,
    order: "group",
    limit: null,
    period,
    compare: false,
    target: null,
    rows: [],
    width: 12,
    height: 1,
  };
  return { component, result, count };
}

/** An average of groups is not the average of their records, so it has no total. */
function totalAmount(
  points: readonly DashboardPoint[],
  aggregate: SummaryAggregate | undefined,
): number | null {
  const amounts = points.flatMap((point) => (point.amount === null ? [] : [point.amount]));
  if (aggregate === "avg" || (aggregate && amounts.length === 0)) return null;
  if (aggregate === "min") return Math.min(...amounts);
  if (aggregate === "max") return Math.max(...amounts);
  return sumAmounts(amounts);
}
