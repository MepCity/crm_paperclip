import type { DayRange } from "@crm/core/dashboards/period";
import type {
  DashboardComponent,
  DashboardComponentType,
  DashboardMeasure,
  DashboardPeriod,
  DashboardShortNumbers,
  DashboardStyle,
} from "@crm/core/dashboards/types";
import type { ReportDateUnit } from "@crm/core/definitions";
import { type FormatOptions, formatDate, formatNumber } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { accessName } from "@/i18n/access-names";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import type { MetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { createReportPresenter } from "@/modules/reports/present";
import type {
  CohortColumn,
  CohortResult,
  ComparatorResult,
  ComparedColumn,
  ComponentResult,
  DashboardPoint,
  MeasureInfo,
  ReadyResult,
} from "./port";
import { READY_DASHBOARDS, READY_TITLES } from "./ready-made";

type Group = Pick<DashboardPoint, "key" | "value">;
export type Translate = (key: MessageKey, values?: MessageValues) => string;

/** Ready-made names speak the interface language until somebody writes another one. */
export const dashboardTitle = (item: { id: string; name: string }, t: Translate) =>
  READY_DASHBOARDS.some(({ id, input }) => id === item.id && input.name === item.name)
    ? t(`dashboards.readyNames.${item.id}` as MessageKey)
    : item.name;
export const componentTitle = (title: string, t: Translate) =>
  READY_TITLES.has(title) ? t(`dashboards.readyMade.${title}` as MessageKey) : title;

/** Names of the stages of a funnel through the same texts as titles. */
export const namedStages = (
  { conversion }: Pick<DashboardComponent, "conversion">,
  nameOf: (name: string) => string,
): Pick<DashboardComponent, "conversion"> =>
  conversion
    ? {
        conversion: {
          first: nameOf(conversion.first),
          stages: conversion.stages.map((stage) => ({ ...stage, name: nameOf(stage.name) })),
        },
      }
    : {};

export const dayRange = ({ from, to }: DayRange, t: Translate, format: FormatOptions) =>
  from === to
    ? formatDate(from, format)
    : t("dashboards.range", { from: formatDate(from, format), to: formatDate(to, format) });
export const periodLabel = (period: DashboardPeriod, t: Translate, format: FormatOptions) =>
  typeof period === "string" ? t(`dashboards.periods.${period}`) : dayRange(period, t, format);

const SHORT = { K: 1e3, M: 1e6, B: 1e9, L: 1e5, C: 1e7 } as const;
/** A large number in the chosen unit. Null: smaller than one unit, so its own digits say more. */
export function shortNumber(
  value: number,
  short: DashboardShortNumbers,
  format: FormatOptions,
): string | null {
  const places = 10 ** short.decimals;
  const amount = Math.round((Math.abs(value) / SHORT[short.unit]) * places) / places;
  if (Math.abs(value) < SHORT[short.unit]) return null;
  return `${formatNumber(value < 0 ? -amount : amount, format)} ${short.unit}`;
}
/** Names a period by its first day, as groups of reports do. */
export const periodName = (
  start: string,
  unit: ReportDateUnit,
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) =>
  createReportPresenter(
    { module: "", ownerNames: {}, currency: null },
    t,
    display,
    format,
  ).groupLabel({ field: PERIOD_FIELD, unit }, { key: start, value: start });
const PERIOD_FIELD: FieldDefinition = {
  apiName: "period",
  label: "",
  dataType: "date",
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
};

export const styleLabel = (type: DashboardComponentType, style: DashboardStyle, t: Translate) =>
  t(`dashboards.styles.${type}.${style}` as MessageKey);

/** A measure with its place in the component, which shortened numbers refer to. */
export interface MeasureSlot {
  slot: number;
  measure: DashboardMeasure;
}
/** Vertical, horizontal and size; or the two numbers of a cohort and its metrics; or lines. */
export function measureSlots(component: DashboardComponent): MeasureSlot[] {
  if (component.type === "comparator")
    return component.rows.map(({ measure }, slot) => ({ slot, measure }));
  const { measure, second, against, size, metrics = [] } = component;
  const list = [measure, second ?? against?.measure, size ?? metrics[0]?.measure].concat(
    metrics.slice(1).map((item) => item.measure),
  );
  return list.flatMap((item, slot) => (item ? [{ slot, measure: item }] : []));
}

/** Texts of one computed component, through the same formatting as reports. */
export function createComponentPresenter(
  result: Pick<ReadyResult, "ownerNames" | "currency" | "relations"> & { module: string },
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
  { forExport = false }: { forExport?: boolean } = {},
) {
  const report = createReportPresenter(result, t, display, format);
  const presenter = forExport ? report.forExport() : report;
  const amount = (measure: MeasureInfo, value: number | null) =>
    value === null
      ? EMPTY_FIELD_DISPLAY
      : measure.field
        ? presenter.aggregateValue(
            {
              field: measure.field,
              ...(measure.function === "count" ? {} : { function: measure.function }),
            },
            value,
          )
        : formatNumber(value, format);
  const group = (grouping: NonNullable<ReadyResult["grouping"]>, point: Group) =>
    presenter.groupLabel(grouping, point);
  return {
    amount,
    /** A column of a cohort: its group, or how many periods after the row's own one it lies. */
    column: (
      result: Pick<CohortResult, "breakdown"> & Partial<Pick<CohortResult, "elapsed">>,
      column: CohortColumn,
    ) =>
      column.duration !== undefined && result.elapsed
        ? t("dashboards.duration", {
            unit: t(`reports.unit.${result.elapsed}`),
            count: formatNumber(column.duration, format),
          })
        : column.offset === undefined || !result.breakdown.unit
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

/** A measure with its module, where the numbers of a component come from several. */
export const measureName = (
  module: string,
  measure: MeasureInfo,
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
) =>
  t("dashboards.element", {
    name: display.getModulePlural(module),
    value: createComponentPresenter(
      { module, ownerNames: {}, currency: null },
      t,
      display,
      format,
    ).measure(measure),
  });

/** What one column of a comparator stands for. */
export function comparedName(
  result: Pick<ComparatorResult, "field" | "unit">,
  column: ComparedColumn,
  t: Translate,
  display: MetadataDisplayAdapter,
  format: FormatOptions,
): string {
  if (column.range) return dayRange(column.range, t, format);
  if (result.unit) return periodName(column.key, result.unit, t, display, format);
  if (result.field)
    return createComponentPresenter(
      { module: result.field.module, ownerNames: {}, currency: null },
      t,
      display,
      format,
    ).group({ field: result.field.field, unit: null }, { key: column.key, value: column.key });
  if (column.name === null) return t("dashboards.unknownPerson");
  return column.role ? accessName(column.name, t) : column.name;
}

/** One digit is enough to compare two periods; null when there is nothing to compare with. */
export function changeOf(now: number | null, before: number | null | undefined): number | null {
  if (!before || now === null) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}
export const changePercent = (result: ReadyResult) =>
  changeOf(result.amount, result.previous?.amount);

/** Why a component has nothing to draw. */
export const isEmptyResult = (component: DashboardComponent, result: ComponentResult) =>
  (result.state === "cohort" && result.rows.length === 0) ||
  (result.state === "conversion" && result.totals[0] === 0) ||
  (result.state === "stage" && result.summary.rows.every((row) => row.total === 0)) ||
  (result.state === "ready" &&
    // A number that is not compared with another period says 0.
    (component.type === "kpi"
      ? result.count === 0 && result.previous?.count === 0
      : component.type === "target"
        ? result.count === 0
        : result.points.length === 0));
