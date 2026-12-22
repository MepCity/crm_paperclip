"use client";

import type {
  DashboardComponent,
  DashboardComponentType,
  DashboardMeasure,
} from "@crm/core/dashboards/types";
import type { ReportAggregateFunction, ReportDateUnit } from "@crm/core/definitions";
import {
  isReportDate,
  isReportGroupable,
  isReportNumber,
} from "@crm/core/definitions/report-fields";
import type { FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { REPORT_MODULES } from "@/modules/reports/report-actions";
import { ComponentView } from "./component-view";
import { PeriodSelect } from "./period-select";
import type { ComponentResult, DashboardActions, ReportSourceOption } from "./port";

export const CHART_TYPES = [
  "column",
  "bar",
  "line",
  "pie",
  "donut",
  "table",
  "funnel",
  "waterfall",
] as const;
const FUNCTIONS: readonly ReportAggregateFunction[] = ["sum", "average", "min", "max"];
const UNITS: readonly ReportDateUnit[] = ["day", "week", "month", "quarter", "year"];
const PREVIEW_DELAY = 400;
const isSingle = (type: DashboardComponentType) => type === "kpi" || type === "target";
const newId = () => crypto.randomUUID();

export function newComponent(type: DashboardComponentType): DashboardComponent {
  return {
    id: newId(),
    type,
    title: "",
    reportId: null,
    module: "",
    criteria: null,
    measure: { function: "count" },
    dateField: "Created_Time",
    grouping: null,
    order: "group",
    limit: null,
    period: null,
    compare: false,
    target: null,
    rows: [],
    width: type === "kpi" ? 3 : 6,
    height: type === "kpi" ? 2 : 3,
  };
}
export const copyComponent = (component: DashboardComponent, title: string) => ({
  ...component,
  id: newId(),
  title: title.slice(0, 255),
});

/** Where a new chart takes its records from: chosen here, or the conditions of a report. */
export function SourceDialog({
  onQuick,
  onReport,
  onCancel,
}: {
  onQuick(): void;
  onReport(): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onCancel()}
      aria-labelledby={titleId}
      panelStyle={{ width: "min(600px, 95vw)" }}
    >
      <div className="space-y-6 p-8">
        <header className="flex items-center justify-between">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("modules.observedFlows.addChart")}
          </h2>
          <Button variant="icon" aria-label={t("common.actions.close")} onPress={onCancel}>
            <Icons.close className="size-5" aria-hidden />
          </Button>
        </header>
        <div className="grid grid-cols-2 gap-6">
          <Button
            aria-label={t("modules.observedFlows.quickChart")}
            variant="secondary"
            onPress={onQuick}
            className="h-44 flex-col gap-2 whitespace-normal"
          >
            <Icons.barChart className="size-10 text-text-muted" aria-hidden />
            <strong>{t("modules.observedFlows.quickChart")}</strong>
            <span className="font-normal">{t("modules.analytics.quickDescription")}</span>
          </Button>
          <Button
            aria-label={t("modules.observedFlows.fromReports")}
            variant="secondary"
            onPress={onReport}
            className="h-44 flex-col gap-2 whitespace-normal"
          >
            <Icons.file className="size-10 text-text-muted" aria-hidden />
            <strong>{t("modules.observedFlows.fromReports")}</strong>
            <span className="font-normal">{t("modules.analytics.reportDescription")}</span>
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-x-5 gap-y-2 sm:grid-cols-[11rem_1fr]">
      <span aria-hidden className="text-text-muted sm:text-right">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/** Form of one component with a live preview of its real numbers. */
export function ComponentDialog({
  initial,
  isNew,
  fromReport = false,
  reports,
  modules = REPORT_MODULES,
  actions,
  onDone,
  onCancel,
}: {
  initial: DashboardComponent;
  isNew: boolean;
  fromReport?: boolean;
  reports: readonly ReportSourceOption[];
  modules?: readonly string[];
  actions: Pick<DashboardActions, "fields" | "preview">;
  onDone(component: DashboardComponent): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const titleId = useId();
  const [draft, setDraft] = useState(initial);
  /** Null: stored conditions are nested and stay as they are. */
  const [criteria, setCriteria] = useState<CriteriaDraft | null>(() =>
    draftFromCriteria(initial.criteria, format.timeZone),
  );
  const [limit, setLimit] = useState<DecimalValue>(initial.limit);
  const [target, setTarget] = useState<DecimalValue>(initial.target);
  const [fields, setFields] = useState<readonly FieldDefinition[]>([]);
  const [users, setUsers] = useState<readonly ValueUser[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [preview, setPreview] = useState<ComponentResult | "error" | undefined>();
  const latest = useRef(0);

  const { module, measure, grouping, type } = draft;
  const useReport = fromReport || draft.reportId !== null;
  const single = isSingle(type);
  const monitor = type === "monitor";
  const update = (patch: Partial<DashboardComponent>) =>
    setDraft((current) => ({ ...current, ...patch }));

  // biome-ignore lint/correctness/useExhaustiveDependencies: the list of a module is read once.
  useEffect(() => {
    if (!module || monitor) return;
    let active = true;
    setStatus("loading");
    setFields([]);
    actions
      .fields(module)
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setFields(result.value.fields);
          setUsers(result.value.users);
        }
        setStatus(result.ok ? "idle" : "error");
      })
      .catch(() => active && setStatus("error"));
    return () => {
      active = false;
    };
  }, [module]);

  const labelOf = (field: FieldDefinition) => display.getFieldLabel(module, field);
  const find = (name: string | undefined) => fields.find((field) => field.apiName === name);
  const byLabel = (accepts: (field: FieldDefinition) => boolean) =>
    fields.filter(accepts).sort((a, b) => compareText(labelOf(a), labelOf(b)));
  const numeric = byLabel(isReportNumber);
  const options = (list: readonly FieldDefinition[]) =>
    list.map((field) => (
      <option key={field.apiName} value={field.apiName}>
        {labelOf(field)}
      </option>
    ));

  /** A new module starts over: fields of the old one mean nothing in it. */
  const chooseModule = (next: string, reportId: string | null = null) => {
    update({
      module: next,
      reportId,
      criteria: null,
      measure: { function: "count" },
      dateField: "Created_Time",
      grouping: null,
    });
    setCriteria(EMPTY_CRITERIA);
  };

  const numberOr = (value: DecimalValue, accepts: (value: number) => boolean) =>
    value === null || (typeof value === "number" && accepts(value));
  const limitOk = numberOr(limit, (n) => Number.isInteger(n) && n >= 1 && n <= 100);
  const targetOk = numberOr(target, (n) => n > 0);
  const complete =
    monitor ||
    (module !== "" &&
      status === "idle" &&
      fields.length > 0 &&
      (!useReport || draft.reportId !== null) &&
      (measure.function === "count" || find(measure.field) !== undefined) &&
      (single || find(grouping?.field) !== undefined) &&
      (criteria === null || isDraftComplete(criteria, fields)) &&
      limitOk &&
      targetOk);
  const measureText = () => {
    const field = measure.function === "count" ? undefined : find(measure.field);
    return measure.function === "count" || !field
      ? `${display.getModulePlural(module)}: ${t("dashboards.count")}`
      : t(`reports.aggregate.${measure.function}`, { field: labelOf(field) });
  };
  const autoTitle = () => {
    const by = single ? undefined : find(grouping?.field);
    return by
      ? t("dashboards.form.autoTitle", { measure: measureText(), grouping: labelOf(by) })
      : measureText();
  };
  const finished: DashboardComponent = {
    ...draft,
    title: draft.title.trim() || (complete && !monitor ? autoTitle().slice(0, 255) : ""),
    criteria: criteria ? criteriaFromDraft(criteria) : draft.criteria,
    grouping: single ? null : grouping,
    compare: type === "kpi" && draft.compare,
    limit: single || typeof limit !== "number" ? null : limit,
    target: type === "target" && typeof target === "number" ? target : null,
  };

  // Everything but the title changes the numbers or the drawing.
  const asked = complete ? JSON.stringify({ ...finished, title: type }) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is the request itself.
  useEffect(() => {
    const request = ++latest.current;
    if (asked === null) {
      setPreview(undefined);
      return;
    }
    const timer = setTimeout(() => {
      actions
        .preview([JSON.parse(asked)], null)
        .then((result) => {
          if (request !== latest.current) return;
          setPreview((result.ok && result.value.results[0]) || "error");
        })
        .catch(() => request === latest.current && setPreview("error"));
    }, PREVIEW_DELAY);
    return () => clearTimeout(timer);
  }, [asked]);

  const orderValue =
    draft.order === "group" && grouping?.direction === "desc" ? "group_desc" : draft.order;
  const typeLabel = t(`dashboards.types.${type}`);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(1200px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="p-8">
        <h2 id={titleId} className="mb-6 text-xl font-semibold">
          {isNew
            ? single
              ? t("dashboards.form.addTitle", { type: typeLabel })
              : t("modules.observedFlows.addChart")
            : t("dashboards.form.editTitle")}
        </h2>
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-5">
          <div className="space-y-4 lg:col-span-3">
            <Row label={t("modules.observedFlows.componentName")}>
              <div className="w-full">
                <TextField
                  label={t("modules.observedFlows.componentName")}
                  hideLabel
                  autoFocus
                  maxLength={255}
                  value={draft.title}
                  placeholder={finished.title}
                  onChange={(title) => update({ title })}
                />
              </div>
            </Row>
            {monitor && <p className="text-text-muted">{t("dashboards.form.monitorHint")}</p>}
            {!monitor && useReport && (
              <Row label={t("dashboards.form.report")}>
                <select
                  className={controlClass}
                  aria-label={t("dashboards.form.report")}
                  value={draft.reportId ?? ""}
                  onChange={(event) => {
                    const report = reports.find(({ id }) => id === event.target.value);
                    chooseModule(report?.module ?? "", report?.id ?? null);
                  }}
                >
                  <option value="">{t("dashboards.form.selectReport")}</option>
                  {reports.map((report) => (
                    <option key={report.id} value={report.id}>
                      {report.name} ({display.getModulePlural(report.module)})
                    </option>
                  ))}
                </select>
                <span className="text-sm text-text-muted">
                  {t(reports.length ? "dashboards.form.reportHint" : "dashboards.form.noReports")}
                </span>
              </Row>
            )}
            {!monitor && !useReport && (
              <Row label={t("dashboards.form.module")}>
                <select
                  className={controlClass}
                  aria-label={t("dashboards.form.module")}
                  value={module}
                  onChange={(event) => chooseModule(event.target.value)}
                >
                  <option value="" disabled>
                    {t("modules.observedFlows.selectModule")}
                  </option>
                  {modules.map((name) => (
                    <option key={name} value={name}>
                      {display.getModulePlural(name)}
                    </option>
                  ))}
                </select>
              </Row>
            )}
            {!monitor && (
              <>
                <Row label={t("modules.observedFlows.measureYAxis")}>
                  <select
                    className={controlClass}
                    aria-label={t("dashboards.form.function")}
                    disabled={!fields.length}
                    value={measure.function}
                    onChange={(event) => {
                      const name = event.target.value as DashboardMeasure["function"];
                      const field =
                        measure.function === "count" ? numeric[0]?.apiName : measure.field;
                      update({
                        measure:
                          name === "count" || !field
                            ? { function: "count" }
                            : { function: name, field },
                      });
                    }}
                  >
                    <option value="count">{t("dashboards.form.countOption")}</option>
                    {numeric.length > 0 &&
                      FUNCTIONS.map((name) => (
                        <option key={name} value={name}>
                          {t(`reports.function.${name}`)}
                        </option>
                      ))}
                  </select>
                  {measure.function !== "count" && (
                    <select
                      className={controlClass}
                      aria-label={t("dashboards.form.measureField")}
                      value={measure.field}
                      onChange={(event) =>
                        update({ measure: { ...measure, field: event.target.value } })
                      }
                    >
                      {options(numeric)}
                    </select>
                  )}
                </Row>
                {!single && (
                  <>
                    <Row label={t("modules.observedFlows.grouping")}>
                      <select
                        className={controlClass}
                        aria-label={t("modules.observedFlows.grouping")}
                        disabled={!fields.length}
                        value={grouping?.field ?? ""}
                        onChange={(event) => {
                          const field = find(event.target.value);
                          if (!field) return;
                          update({
                            grouping: {
                              field: field.apiName,
                              direction: grouping?.direction ?? "asc",
                              ...(isReportDate(field) ? { unit: grouping?.unit ?? "month" } : {}),
                            },
                          });
                        }}
                      >
                        <option value="" disabled>
                          {t("modules.observedFlows.selectGrouping")}
                        </option>
                        {options(byLabel(isReportGroupable))}
                      </select>
                      {grouping?.unit && (
                        <select
                          className={controlClass}
                          aria-label={t("dashboards.form.unit")}
                          value={grouping.unit}
                          onChange={(event) =>
                            update({
                              grouping: { ...grouping, unit: event.target.value as ReportDateUnit },
                            })
                          }
                        >
                          {UNITS.map((unit) => (
                            <option key={unit} value={unit}>
                              {t(`reports.unit.${unit}`)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Row>
                    <Row label={t("dashboards.form.order")}>
                      <select
                        className={controlClass}
                        aria-label={t("dashboards.form.order")}
                        disabled={!grouping}
                        value={orderValue}
                        onChange={(event) => {
                          const next = event.target.value as typeof orderValue;
                          update({
                            order: next === "group_desc" ? "group" : next,
                            grouping: grouping && {
                              ...grouping,
                              direction: next === "group_desc" ? "desc" : "asc",
                            },
                          });
                        }}
                      >
                        {(["group", "group_desc", "value_desc", "value_asc"] as const).map(
                          (name) => (
                            <option key={name} value={name}>
                              {t(`dashboards.form.orders.${name}`)}
                            </option>
                          ),
                        )}
                      </select>
                      <div className="w-44">
                        <DecimalField
                          label={t("dashboards.form.limit")}
                          description={t("dashboards.form.limitHint")}
                          value={limit}
                          maximumFractionDigits={0}
                          minValue={1}
                          maxValue={100}
                          onChange={setLimit}
                        />
                      </div>
                    </Row>
                  </>
                )}
                {type === "target" && (
                  <Row label={t("dashboards.form.target")}>
                    <DecimalField
                      label={t("dashboards.form.target")}
                      hideLabel
                      value={target}
                      minValue={0}
                      onChange={setTarget}
                    />
                  </Row>
                )}
              </>
            )}
            <Row label={t("dashboards.period")}>
              <PeriodSelect
                label={t("dashboards.period")}
                emptyLabel={t("dashboards.noPeriod")}
                value={draft.period}
                onChange={(period) => update({ period })}
              />
              {!monitor && (
                <select
                  className={controlClass}
                  aria-label={t("dashboards.form.dateField")}
                  disabled={!fields.length}
                  value={draft.dateField}
                  onChange={(event) => update({ dateField: event.target.value })}
                >
                  {options(byLabel((field) => isReportDate(field)))}
                </select>
              )}
            </Row>
            {type === "kpi" && (
              <Row label="">
                <Checkbox
                  label={t("dashboards.form.compare")}
                  isSelected={draft.compare}
                  onChange={(compare) => update({ compare })}
                />
              </Row>
            )}
            {!monitor && fields.length > 0 && (
              <section
                aria-label={t("modules.observedFlows.criteriaFilter")}
                className="space-y-3 rounded border border-border p-4"
              >
                <h3 className="font-semibold">{t("modules.observedFlows.criteriaFilter")}</h3>
                {criteria ? (
                  <CriteriaEditor
                    module={module}
                    fields={fields}
                    users={users}
                    draft={criteria}
                    onChange={setCriteria}
                  />
                ) : (
                  <>
                    <p>{t("modules.definitionWrites.complexFilter")}</p>
                    <Button
                      variant="secondary"
                      size="compact"
                      onPress={() => setCriteria(EMPTY_CRITERIA)}
                    >
                      {t("reports.builder.replaceFilters")}
                    </Button>
                  </>
                )}
              </section>
            )}
          </div>
          <div className="lg:col-span-2">
            {!single && !monitor && (
              <select
                className={`${controlClass} mb-4 block`}
                aria-label={t("modules.observedFlows.chartType")}
                value={type}
                onChange={(event) => update({ type: event.target.value as DashboardComponentType })}
              >
                {CHART_TYPES.map((name) => (
                  <option key={name} value={name}>
                    {t(`dashboards.types.${name}`)}
                  </option>
                ))}
              </select>
            )}
            <section
              aria-label={t("modules.observedFlows.chartPreview")}
              className="flex h-80 flex-col rounded border border-border p-4"
            >
              {!module && !monitor ? (
                <p className="m-auto text-center text-text-muted">
                  {t("modules.observedFlows.selectAModuleToDisplayAVisualPreview")}
                </p>
              ) : status === "error" || preview === "error" ? (
                <p role="alert" className="m-auto text-center text-danger">
                  {t("dashboards.errors.unavailable")}
                </p>
              ) : !complete && status === "idle" ? (
                <p className="m-auto text-center text-text-muted">
                  {t("dashboards.form.incomplete")}
                </p>
              ) : (
                <ComponentView component={finished} result={preview} period={null} />
              )}
            </section>
          </div>
        </div>
        <footer className="mt-8 flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("modules.observedFlows.cancel")}
          </Button>
          <Button isDisabled={!complete || !finished.title} onPress={() => onDone(finished)}>
            {t("modules.observedFlows.done")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
