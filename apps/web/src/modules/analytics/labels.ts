import type { DayRange } from "@crm/core/dashboards/period";
import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards/types";
import { type FormatOptions, formatDate, formatNumber } from "@crm/core/format";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { createReportPresenter } from "@/modules/reports/present";
import type {
  CohortColumn,
  CohortResult,
  ComponentResult,
  DashboardPoint,
  MeasureInfo,
  ReadyResult,
} from "./port";
import { ORG_OVERVIEW_ID } from "./ready-made";

type Group = Pick<DashboardPoint, "key" | "value">;
export type Translate = (key: MessageKey, values?: MessageValues) => string;

/** The ready-made dashboard speaks the interface language; saved ones keep their own words. */
export const dashboardTitle = (item: { id: string; name: string }, t: Translate) =>
  item.id === ORG_OVERVIEW_ID ? t("modules.analytics.orgOverview") : item.name;
export const componentTitle = (title: string, readyMade: boolean, t: Translate) =>
  readyMade ? t(`dashboards.readyMade.${title}` as MessageKey) : title;

export const dayRange = ({ from, to }: DayRange, t: Translate, format: FormatOptions) =>
  from === to
    ? formatDate(from, format)
    : t("dashboards.range", { from: formatDate(from, format), to: formatDate(to, format) });
export const periodLabel = (period: DashboardPeriod, t: Translate, format: FormatOptions) =>
  typeof period === "string" ? t(`dashboards.periods.${period}`) : dayRange(period, t, format);

/** Texts of one computed component, through the same formatting as reports. */
export function createComponentPresenter(
  result: Pick<ReadyResult, "ownerNames" | "currency" | "relations"> & { module: string },
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) {
  const presenter = createReportPresenter(result, t, display, format);
  const amount = (measure: MeasureInfo, value: number | null) =>
    value === null
      ? EMPTY_FIELD_DISPLAY
      : measure.field
        ? presenter.aggregateValue({ field: measure.field }, value)
        : formatNumber(value, format);
  const group = (grouping: NonNullable<ReadyResult["grouping"]>, point: Group) =>
    presenter.groupLabel(grouping, point);
  return {
    amount,
    /** A column of a cohort: its group, or how many periods after the row's own one it lies. */
    column: (result: Pick<CohortResult, "breakdown">, column: CohortColumn) =>
      column.offset === undefined || !result.breakdown.unit
        ? group(result.breakdown, column)
        : t("dashboards.elapsed", {
            unit: t(`reports.unit.${result.breakdown.unit}`),
            count: formatNumber(column.offset, format),
          }).replace("+-", "−"),
    measure: (measure: MeasureInfo) =>
      measure.field && measure.function !== "count"
        ? presenter.aggregateLabel({ field: measure.field, function: measure.function })
        : t("dashboards.count"),
    grouping: (grouping: NonNullable<ReadyResult["grouping"]>) => presenter.groupingLabel(grouping),
    group,
  };
}

/** One digit is enough to compare two periods; null when there is nothing to compare with. */
export function changePercent(result: ReadyResult): number | null {
  const before = result.previous?.amount;
  if (!before || result.amount === null) return null;
  return Math.round(((result.amount - before) / Math.abs(before)) * 1000) / 10;
}

/** Why a component has nothing to draw. */
export const isEmptyResult = (component: DashboardComponent, result: ComponentResult) =>
  (result.state === "cohort" && result.rows.length === 0) ||
  (result.state === "ready" &&
    (component.type === "kpi" || component.type === "target"
      ? result.count === 0 && !result.previous?.count
      : result.points.length === 0));
