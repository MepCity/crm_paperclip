"use client";

import { dashboardPeriodDays } from "@crm/core/dashboards/period";
import type { DashboardComponentType, DashboardPeriod } from "@crm/core/dashboards/types";
import { zonedDay } from "@crm/core/format";
import { isClosed } from "@crm/core/masking/model";
import type {
  FieldDefinition,
  ModuleApiName,
  SummaryAggregate,
  SummaryInterval,
  SummaryQuery,
} from "@crm/core/records";
import {
  canSummarizeAmount,
  canSummarizeBy,
  isSummaryDate,
  SUMMARY_AGGREGATES,
  SUMMARY_INTERVALS,
} from "@crm/core/records/summary-groups";
import { ChartBar, ChartColumn, ChartLine, ChartPie, CircleDot, Funnel, Table } from "lucide-react";
import type { ReactNode } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { RecordTableFooter } from "@/components/records/list/record-table-footer";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordSummary } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { combineCriteriaAnd } from "@/lib/records/filter-criteria";
import { homeCurrencyCode } from "@/lib/records/record-format";
import { ComponentView } from "@/modules/analytics/component-view";
import { PeriodSelect } from "@/modules/analytics/period-select";
import { summaryChart } from "./summary-chart";
import { useSavedSettings } from "./use-saved-settings";
import "./chart-view.css";

const CHART_TYPES = [
  "column",
  "bar",
  "line",
  "pie",
  "donut",
  "funnel",
  "table",
] as const satisfies readonly DashboardComponentType[];
type ChartType = (typeof CHART_TYPES)[number];
const CHART_ICONS = {
  column: ChartColumn,
  bar: ChartBar,
  line: ChartLine,
  pie: ChartPie,
  donut: CircleDot,
  funnel: Funnel,
  table: Table,
};
/** The names the report texts use for the functions of a summary. */
const FUNCTION_NAMES = { sum: "sum", avg: "average", min: "min", max: "max" } as const;
const COUNT = "count";

interface ChartSettings {
  type: ChartType;
  groupBy: string;
  interval: SummaryInterval;
  /** `count`, or a function and its field: `sum:Amount`. */
  measure: string;
  dateField: string;
  period: DashboardPeriod | null;
}

export interface ChartViewProps {
  module: ModuleApiName;
  /** Accessible name of the chart. */
  label: string;
  /** Fields the reader may see, with translated labels. */
  fields: readonly FieldDefinition[];
  /** The records of the list: its view, filters and conditions. */
  query: Omit<SummaryQuery, "groupBy" | "interval" | "sum" | "aggregate">;
  ownerNames: Readonly<Record<string, string>>;
  /** Where the choices are kept when it is not the chart of the whole list. */
  settingsKey?: string;
}

/** The records of the list, counted or added up per group and drawn as a chart. */
export function ChartView({
  module,
  label,
  fields,
  query,
  ownerNames,
  settingsKey = `list.chart.${module}`,
}: ChartViewProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const visible = fields.filter((field) => field.views.view && !isClosed(field));
  const groups = visible.filter(canSummarizeBy);
  const dates = visible.filter(isSummaryDate);
  const amounts = visible.filter(canSummarizeAmount);
  const byLabel = (items: readonly FieldDefinition[]) =>
    [...items].sort((a, b) => a.label.localeCompare(b.label, display.language));
  const [saved, change] = useSavedSettings<ChartSettings>(settingsKey, {
    type: "column",
    groupBy: "Created_Time",
    interval: "day",
    measure: COUNT,
    dateField: "Created_Time",
    period: null,
  });
  // A choice can name a field that was removed or hidden since.
  const group = groups.find((field) => field.apiName === saved.groupBy) ?? groups[0];
  const dateField = dates.find((field) => field.apiName === saved.dateField) ?? dates[0];
  const type = CHART_TYPES.find((item) => item === saved.type) ?? "column";
  const interval = SUMMARY_INTERVALS.find((item) => item === saved.interval) ?? "day";
  const [name = "", amountName] = saved.measure.split(":");
  const amount = amounts.find((field) => field.apiName === amountName);
  const aggregate = amount && SUMMARY_AGGREGATES.find((item) => item === name);
  const measure =
    amount && aggregate
      ? { function: FUNCTION_NAMES[aggregate], field: amount }
      : ({ function: "count", field: null } as const);

  const today = zonedDay(Date.now(), format.timeZone);
  const range = saved.period && dateField ? dashboardPeriodDays(saved.period, today).current : null;
  const filters = combineCriteriaAnd([
    query.filters,
    range && dateField
      ? { field: dateField.apiName, comparator: "between", value: [range.from, range.to] }
      : undefined,
  ]);
  const summary = useRecordSummary(
    module,
    {
      ...query,
      ...(filters ? { filters } : {}),
      groupBy: group?.apiName ?? "",
      ...(group && isSummaryDate(group) ? { interval } : {}),
      ...(amount && aggregate ? { sum: amount.apiName, aggregate } : {}),
    },
    { enabled: group !== undefined },
  );
  if (!group) return <p className="p-6 text-md text-text-muted">{t("records.chart.noFields")}</p>;

  const { component, result, count } = summaryChart({
    id: module,
    label,
    type,
    group,
    unit: isSummaryDate(group) ? interval : null,
    measure,
    aggregate,
    groups: summary.data,
    failed: summary.isError,
    dateField: dateField?.apiName ?? "",
    period: saved.period,
    range,
    ownerNames,
    currency: measure.field?.dataType === "currency" ? homeCurrencyCode(format) : null,
  });
  const TypeIcon = CHART_ICONS[type];
  const functionLabel = (item: SummaryAggregate, field: FieldDefinition) =>
    t(`reports.aggregate.${FUNCTION_NAMES[item]}`, { field: field.label });

  return (
    <section
      aria-label={t("records.chart.label", { module: label })}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
    >
      <div className="list-chart-toolbar border-b border-panel-border text-md">
        <Choice
          label={t("records.chart.groupBy")}
          value={group.apiName}
          onChange={(groupBy) => change({ groupBy })}
          options={byLabel(groups).map((field) => [field.apiName, field.label])}
        />
        {isSummaryDate(group) ? (
          <Choice
            label={t("dashboards.form.unit")}
            className="list-chart-unit"
            hideLabel
            value={interval}
            onChange={(next) => change({ interval: next as SummaryInterval })}
            options={SUMMARY_INTERVALS.map((unit) => [unit, t(`reports.unit.${unit}`)])}
          />
        ) : null}
        <AddButton label={t("records.chart.addGroup")} />
        <Choice
          label={t("records.chart.measure")}
          value={amount && aggregate ? saved.measure : COUNT}
          onChange={(next) => change({ measure: next })}
          options={[
            [COUNT, t("dashboards.form.countOption")],
            ...byLabel(amounts).flatMap((field) =>
              SUMMARY_AGGREGATES.map(
                (item) => [`${item}:${field.apiName}`, functionLabel(item, field)] as const,
              ),
            ),
          ]}
        />
        <AddButton label={t("records.chart.addMeasure")} />
        <div className="list-chart-tools">
          <Choice
            label={t("records.chart.type")}
            className="list-chart-kind"
            icon={<TypeIcon aria-hidden className="size-4" />}
            hideLabel
            value={type}
            onChange={(next) => change({ type: next as ChartType })}
            options={CHART_TYPES.map((item) => [item, t(`dashboards.types.${item}`)])}
          />
          {dateField ? (
            <div className="list-chart-dates">
              <Choice
                label={t("dashboards.form.dateField")}
                hideLabel
                value={dateField.apiName}
                onChange={(next) => change({ dateField: next })}
                options={byLabel(dates).map((field) => [field.apiName, field.label])}
              />
              <PeriodSelect
                compact
                label={t("dashboards.period")}
                emptyLabel={t("records.chart.anyTime")}
                value={saved.period}
                onChange={(period) => change({ period })}
              />
            </div>
          ) : null}
          <MenuTrigger>
            <Button variant="ghost" size="compact" aria-label={t("records.chart.actions")}>
              <Icons.ellipsis aria-hidden className="size-4" />
            </Button>
            <Menu aria-label={t("records.chart.actions")}>
              <MenuItem onAction={() => void summary.refetch()}>
                {t("records.list.refresh")}
              </MenuItem>
            </Menu>
          </MenuTrigger>
        </div>
      </div>
      <div className="list-chart-drawing flex min-h-0 flex-1 flex-col p-4" data-part="chart">
        <ComponentView component={component} result={result} />
      </div>
      <RecordTableFooter
        total={summary.data ? count : null}
        page={1}
        pageSize={1}
        recordCount={0}
        moreRecords={false}
        previousHref={null}
        nextHref={null}
      />
    </section>
  );
}

function Choice({
  label,
  hideLabel,
  className,
  icon,
  value,
  onChange,
  options,
}: {
  label: string;
  hideLabel?: boolean;
  className?: string;
  icon?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [value: string, label: string])[];
}) {
  return (
    <label className={`list-chart-choice ${className ?? ""}`}>
      <span className={hideLabel ? "sr-only" : "text-text-muted"}>{label}</span>
      {icon}
      <select
        className={controlClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A second grouping or measure exists in the reference CRM and not here yet. */
function AddButton({ label }: { label: string }) {
  return (
    <Button
      variant="ghost"
      size="compact"
      aria-label={label}
      laterModule="P3"
      className="list-chart-add"
    >
      <span aria-hidden>+</span>
    </Button>
  );
}
