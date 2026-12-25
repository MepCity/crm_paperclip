"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import type { DefinitionResult, ReportChart } from "@crm/core/definitions";
import { REPORT_CHART_DATE_UNITS, REPORT_CHART_TYPES } from "@crm/core/definitions/types";
import { useEffect, useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import type { DecimalValue } from "@/components/ui/decimal-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  GroupingFields,
  isChartLimit,
  MeasureFields,
  OrderFields,
  useFieldChoices,
} from "@/modules/analytics/chart-fields";
import { ComponentView, type RecordsLink } from "@/modules/analytics/component-view";
import { suggestedChart } from "./chart";
import type { ReportResult } from "./port";
import { reportRowCount, showsJoinedRows } from "./report-count";
import type { ReportFields } from "./report-fields";
import { useReportPresenter } from "./report-table";

const PREVIEW_DELAY = 400;

/** The drawing of a dashboard component, fed by the report instead of a dashboard. */
const asComponent = (chart: ReportChart, title: string): DashboardComponent => ({
  id: "chart",
  title,
  reportId: null,
  module: "",
  criteria: null,
  dateField: "Created_Time",
  period: null,
  compare: false,
  target: null,
  rows: [],
  width: 12,
  height: 3,
  ...chart,
});
/** The records of the report as a chart, or why this person cannot see it. */
export function ChartDrawing({
  result,
  title,
  link = null,
}: {
  result: ReportResult;
  title: string;
  link?: RecordsLink | null;
}) {
  const t = useUiTranslations();
  if (!result.chart) return null;
  const { definition, drawing } = result.chart;
  if (!drawing)
    return (
      <p role="alert" className="m-auto text-center text-text-muted">
        {t("reports.chart.restricted")}
      </p>
    );
  return (
    <ComponentView
      component={asComponent(definition, title)}
      link={link}
      result={{
        id: "chart",
        state: "ready",
        module: result.module,
        relations: result.relations,
        ownerNames: result.ownerNames,
        count: reportRowCount(result),
        previous: null,
        range: null,
        ...drawing,
      }}
    />
  );
}

/** The chart above the table. It draws the same records, also while a filter is applied. */
export function ReportChartCard({
  result,
  canEdit,
  busy,
  onEdit,
  onRemove,
  link,
}: {
  result: ReportResult;
  canEdit: boolean;
  busy: boolean;
  onEdit(): void;
  onRemove(): void;
  link: RecordsLink | null;
}) {
  const t = useUiTranslations();
  const presenter = useReportPresenter(result);
  const drawing = result.chart?.drawing;
  const title = drawing
    ? t("dashboards.form.autoTitle", {
        measure:
          drawing.measure.field && drawing.measure.function !== "count"
            ? presenter.aggregateLabel({
                field: drawing.measure.field,
                function: drawing.measure.function,
              })
            : t(showsJoinedRows(result) ? "reports.rowCount" : "reports.recordCount"),
        grouping: presenter.groupingLabel(drawing.grouping),
      })
    : t("reports.chart.title");
  return (
    <section
      aria-label={t("reports.chart.title")}
      className="mx-3 mb-3 rounded border border-border bg-surface p-4"
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {canEdit && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="compact"
              className="px-3"
              isDisabled={busy}
              onPress={onEdit}
            >
              {t("reports.chart.edit")}
            </Button>
            <Button
              variant="secondary"
              size="compact"
              className="px-3"
              isDisabled={busy}
              onPress={onRemove}
            >
              {t("reports.chart.remove")}
            </Button>
          </div>
        )}
      </header>
      <div className="flex h-72 flex-col">
        <ChartDrawing result={result} title={title} link={link} />
      </div>
    </section>
  );
}

/** Creates or changes the chart, with a live preview over the records of the report. */
export function ReportChartDialog({
  result,
  fields,
  busy,
  error,
  preview: read,
  onSave,
  onCancel,
}: {
  result: ReportResult;
  fields: ReportFields;
  busy: boolean;
  /** Why the last attempt to save failed. */
  error: string | null;
  preview(chart: ReportChart): Promise<DefinitionResult<ReportResult>>;
  onSave(chart: ReportChart): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const { module } = result;
  const [draft, setDraft] = useState(() => result.chart?.definition ?? suggestedChart(result));
  const [limit, setLimit] = useState<DecimalValue>(draft.limit);
  const [preview, setPreview] = useState<ReportResult | "error" | undefined>();
  const latest = useRef(0);
  const { find } = useFieldChoices(module, fields.fields);
  const update = (change: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...change }));

  const { grouping, measure } = draft;
  const finished: ReportChart | null =
    fields.status === "ready" &&
    grouping &&
    find(grouping.field) &&
    (measure.function === "count" || find(measure.field)) &&
    isChartLimit(limit)
      ? { ...draft, grouping, limit: typeof limit === "number" ? limit : null }
      : null;
  const asked = finished ? JSON.stringify(finished) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is the request itself.
  useEffect(() => {
    const request = ++latest.current;
    setPreview(undefined);
    if (asked === null) return;
    const timer = setTimeout(() => {
      read(JSON.parse(asked)).then(
        (answer) => request === latest.current && setPreview(answer.ok ? answer.value : "error"),
        () => request === latest.current && setPreview("error"),
      );
    }, PREVIEW_DELAY);
    return () => clearTimeout(timer);
  }, [asked]);

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(1200px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="p-8">
        <h2 id={titleId} className="mb-6 text-xl font-semibold">
          {t(result.chart ? "reports.chart.edit" : "reports.chart.create")}
        </h2>
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-5">
          <div className="min-w-0 space-y-4 lg:col-span-3">
            {fields.status === "error" ? (
              <p role="alert">
                {t("reports.fieldsError")}{" "}
                <Button variant="secondary" size="compact" onPress={fields.load}>
                  {t("modules.assignment.retry")}
                </Button>
              </p>
            ) : (
              <>
                <MeasureFields
                  module={module}
                  fields={fields.fields}
                  measure={measure}
                  moduleCounts
                  onChange={(next) => update({ measure: next })}
                />
                <GroupingFields
                  units={REPORT_CHART_DATE_UNITS}
                  module={module}
                  fields={fields.fields}
                  grouping={grouping}
                  onChange={(next) => update({ grouping: next })}
                />
                <OrderFields
                  order={draft.order}
                  grouping={grouping}
                  limit={limit}
                  onChange={update}
                  onLimit={setLimit}
                />
              </>
            )}
          </div>
          <div className="min-w-0 lg:col-span-2">
            <select
              className={`${controlClass} mb-4 block max-w-full`}
              aria-label={t("modules.observedFlows.chartType")}
              value={draft.type}
              onChange={(event) => update({ type: event.target.value as ReportChart["type"] })}
            >
              {REPORT_CHART_TYPES.map((name) => (
                <option key={name} value={name}>
                  {t(`dashboards.types.${name}`)}
                </option>
              ))}
            </select>
            <section
              aria-label={t("modules.observedFlows.chartPreview")}
              className="flex h-80 flex-col rounded border border-border p-4"
            >
              {preview === "error" ? (
                <p role="alert" className="m-auto text-center text-danger">
                  {t("dashboards.errors.unavailable")}
                </p>
              ) : preview ? (
                <ChartDrawing result={preview} title={t("reports.chart.title")} />
              ) : (
                <p role="status" className="m-auto text-center text-text-muted">
                  {t(
                    finished || fields.status !== "ready"
                      ? "dashboards.card.loading"
                      : "reports.chart.incomplete",
                  )}
                </p>
              )}
            </section>
          </div>
        </div>
        <footer className="mt-8 flex items-center justify-end gap-3">
          {error && (
            <p role="alert" className="mr-auto text-danger">
              {error}
            </p>
          )}
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={!finished || busy} onPress={() => finished && onSave(finished)}>
            {t("reports.chart.save")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
