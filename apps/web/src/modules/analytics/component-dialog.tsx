"use client";

import {
  COHORT_PERIODS,
  type DashboardComponent,
  type DashboardComponentType,
  type DashboardMeasure,
  type DashboardStages,
  type DashboardStyle,
  isFilterField,
  isSingleValue,
  stylesOf,
} from "@crm/core/dashboards/types";
import { isReportDate } from "@crm/core/definitions/report-fields";
import { REPORT_CHART_TYPES } from "@crm/core/definitions/types";
import type { Criteria } from "@crm/core/records";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useOffered } from "@/lib/made-modules-context";
import { REPORT_MODULES } from "@/modules/reports/report-actions";
import { AnomalyFields } from "./anomaly-fields";
import {
  FormRow,
  GroupingFields,
  isChartLimit,
  MeasureFields,
  OrderFields,
  useFieldChoices,
} from "./chart-fields";
import { CohortFields } from "./cohort-fields";
import { ComparatorFields, newComparison } from "./comparator-fields";
import { ComponentView } from "./component-view";
import { ConversionFields, isConversionReady, newConversion } from "./conversion-fields";
import {
  CriteriaPart,
  FilterFieldsChoice,
  isUsableCriteria,
  type Patch,
  ShortNumberFields,
  useModuleFields,
} from "./form-parts";
import { type MeasureSlot, measureSlots, styleLabel } from "./labels";
import { PeriodSelect } from "./period-select";
import { CategoryFields, PlaneFields } from "./plane-fields";
import type { ComponentResult, DashboardActions, ReportSourceOption, ShareSubjects } from "./port";
import { StageFields } from "./stage-fields";

export const CHART_TYPES = [...REPORT_CHART_TYPES, "heatmap"] as const;
const canStack = (type: DashboardComponentType) => type === "column" || type === "bar";
const PREVIEW_DELAY = 400;
const newId = () => crypto.randomUUID();

const CREATED = "Created_Time";
/** What starts over with the module: fields of the old one mean nothing in the new one. */
function freshParts(
  type: DashboardComponentType,
  style: DashboardStyle | undefined,
  module: string,
): Patch {
  const plane = type === "quadrant" || type === "zone";
  const dated = module !== "" && (type === "anomaly" || (type === "cohort" && style === "basic"));
  return {
    criteria: null,
    measure: { function: "count" },
    dateField: CREATED,
    // The date everything has is a start for finding unusual periods.
    grouping: dated ? { field: CREATED, direction: "asc", unit: "month" } : null,
    breakdown: type === "heatmap" ? { field: "", direction: "asc" } : undefined,
    conversion: type === "conversion" ? newConversion() : undefined,
    related: undefined,
    pending: undefined,
    second: plane ? { function: "count" } : undefined,
    size: plane && style === "advanced" ? { function: "count" } : undefined,
    borders: undefined,
    categories: undefined,
    elapsed:
      type === "cohort"
        ? { from: CREATED, to: "", unit: "day", first: 1, last: COHORT_PERIODS }
        : undefined,
    against: undefined,
    metrics: undefined,
    ratio: undefined,
    split: undefined,
    stages: type === "stage" ? { field: "", won: [], lost: [], days: 1 } : undefined,
    filter: undefined,
  };
}
/** Leaves out the optional parts a patch takes away. */
function patched(component: DashboardComponent, patch: Patch): DashboardComponent {
  const next = { ...component, ...patch };
  return Object.fromEntries(
    Object.entries(next).filter(([, value]) => value !== undefined),
  ) as unknown as DashboardComponent;
}

export function newComponent(
  type: DashboardComponentType,
  style: DashboardStyle | undefined = stylesOf(type)[0],
): DashboardComponent {
  const wide =
    type === "cohort" || type === "comparator" || type === "stage" || type === "conversion";
  return patched(
    {
      id: newId(),
      type,
      title: "",
      reportId: null,
      module: "",
      criteria: null,
      measure: { function: "count" },
      dateField: CREATED,
      grouping: null,
      order: "group",
      limit: null,
      period: null,
      compare: false,
      target: null,
      rows: [],
      width: type === "kpi" ? 3 : wide ? 12 : 6,
      height: type === "kpi" ? 2 : 3,
    },
    {
      ...freshParts(type, style, ""),
      style,
      ...(type === "comparator" ? { comparison: newComparison("users") } : {}),
    },
  );
}
/** The same component in another look, with the parts that look needs. */
function withStyle(
  component: DashboardComponent,
  style: DashboardStyle,
  isDate: (field: string) => boolean,
): Patch {
  const { type, grouping, categories, size, metrics } = component;
  const advanced = style === "advanced";
  if (type === "quadrant" || type === "zone")
    return { style, size: advanced ? (size ?? { function: "count" }) : undefined };
  if (type !== "cohort") return { style };
  const fits = !grouping || advanced || (style === "basic") === isDate(grouping.field);
  return {
    style,
    metrics: advanced ? metrics : undefined,
    ...(fits ? {} : { grouping: null }),
    categories: fits ? categories : undefined,
  };
}

/** Values a number field of the form holds while nothing usable is typed. */
const isTyped = (list: readonly number[]) => list.every((value) => Number.isFinite(value));
const ascends = (list: readonly number[]) =>
  isTyped(list) && list.every((value, index) => index === 0 || value > (list[index - 1] as number));
const areCategoriesReady = (list: NonNullable<DashboardComponent["categories"]>) =>
  new Set(list.map(({ name }) => name.trim())).size === list.length &&
  list.every(
    (item) =>
      item.name.trim() !== "" &&
      ("values" in item
        ? item.values.length > 0
        : (item.from !== null || item.to !== null) &&
          isTyped([item.from ?? 0, item.to ?? 0]) &&
          (item.from === null || item.to === null || item.from < item.to)),
  );
const areStagesReady = ({ field, won, lost, days, eachDays }: DashboardStages) =>
  field !== "" && won.length + lost.length > 0 && isTyped([days, ...Object.values(eachDays ?? {})]);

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

/** Form of one component with a live preview of its real numbers. */
export function ComponentDialog({
  initial,
  isNew,
  fromReport = false,
  reports,
  modules: readable = REPORT_MODULES,
  people,
  roles,
  actions,
  onDone,
  onCancel,
}: {
  initial: DashboardComponent;
  isNew: boolean;
  fromReport?: boolean;
  reports: readonly ReportSourceOption[];
  modules?: readonly string[];
  /** Who a comparator can put side by side. */
  people: ShareSubjects["users"];
  roles: ShareSubjects["roles"];
  actions: Pick<DashboardActions, "fields" | "links" | "preview">;
  onDone(component: DashboardComponent): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const titleId = useId();
  const modules = readable.filter(
    useOffered([initial.module, initial.ratio?.module, ...initial.rows.map((row) => row.module)]),
  );
  const [draft, setDraft] = useState(initial);
  const [limit, setLimit] = useState<DecimalValue>(initial.limit);
  const [target, setTarget] = useState<DecimalValue>(initial.target);
  const [dated, setDated] = useState(initial.period !== null);
  /** Parts of the form with conditions somebody has not finished. */
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const onIncomplete = useCallback(
    (key: string, incomplete: boolean) =>
      setPending((current) => {
        if (current.has(key) === incomplete) return current;
        const next = new Set(current);
        if (incomplete) next.add(key);
        else next.delete(key);
        return next;
      }),
    [],
  );
  const [preview, setPreview] = useState<ComponentResult | "error" | undefined>();
  const latest = useRef(0);

  const { module, measure, grouping, type, breakdown, second, elapsed, stages, comparison } = draft;
  const isChart = (CHART_TYPES as readonly string[]).includes(type);
  const useReport = fromReport || draft.reportId !== null;
  const single = isSingleValue(type);
  const monitor = type === "monitor";
  const comparator = type === "comparator";
  const stage = type === "stage";
  const conversion = type === "conversion";
  const plane = type === "quadrant" || type === "zone";
  /** One module and one measure, as most kinds have. */
  const simple = !monitor && !comparator;
  const update = (patch: Patch) => setDraft((current) => patched(current, patch));

  /** Every line of a comparator may count another module; fields are shared only within one. */
  const shared = !comparator || comparison?.by === "picklist" || draft.rows.length > 0;
  const own = useModuleFields(
    actions,
    monitor || !shared || draft.rows.some((row) => row.module !== module) ? "" : module,
  );
  const { fields, users, status } = own;
  const other = useModuleFields(actions, draft.ratio?.module ?? "");
  const { labelOf, find, byLabel, options } = useFieldChoices(module, fields);

  const chooseModule = (next: string, reportId: string | null = null) => {
    const { conversion: made, breakdown: columns, ...fresh } = freshParts(type, draft.style, next);
    update({
      module: next,
      reportId,
      ...fresh,
      breakdown: breakdown && { field: "", direction: "asc" },
      // Names somebody wrote stay; the way through the modules starts elsewhere now.
      conversion: made && {
        first: draft.conversion?.first ?? "",
        stages: made.stages.map((item, at) => ({
          ...item,
          name: draft.conversion?.stages[at]?.name ?? "",
        })),
      },
    });
    setPending(new Set());
    if (stage) setDated(false);
  };

  const numberOr = (value: DecimalValue, accepts: (value: number) => boolean) =>
    value === null || (typeof value === "number" && accepts(value));
  const isKnown = (shown: DashboardMeasure | undefined, list = fields) =>
    shown === undefined ||
    shown.function === "count" ||
    list.some(({ apiName }) => apiName === shown.field);
  const usable = (criteria: Criteria | null, list = fields) =>
    isUsableCriteria(criteria, list, format.timeZone);
  const sameMeasures = plane && JSON.stringify(second) === JSON.stringify(measure);
  const { ratio, against, metrics = [], borders, short, filter } = draft;
  const slots = monitor || type === "anomaly" ? [] : measureSlots(draft);
  const parametersReady =
    comparator &&
    draft.rows.length > 0 &&
    (comparison?.values.length ?? 0) >= 2 &&
    (comparison?.by !== "picklist" || comparison.field !== "");
  const measuresReady =
    module !== "" &&
    status === "idle" &&
    fields.length > 0 &&
    (!useReport || draft.reportId !== null) &&
    [measure, second, draft.size, against?.measure, ...metrics.map((item) => item.measure)].every(
      (item) => isKnown(item),
    ) &&
    [draft.criteria, against?.criteria ?? null, ...metrics.map((item) => item.criteria)].every(
      (item) => usable(item),
    ) &&
    (single || stage || (conversion && !grouping) || find(grouping?.field) !== undefined) &&
    (!draft.conversion || isConversionReady(draft.conversion)) &&
    (type === "cohort" ||
      !breakdown ||
      (find(breakdown.field) !== undefined &&
        (breakdown.field !== grouping?.field || breakdown.unit !== grouping?.unit))) &&
    // The same grouping or number twice says nothing.
    (type !== "cohort" ||
      (elapsed
        ? find(elapsed.from) !== undefined && find(elapsed.to) !== undefined
        : find(breakdown?.field) !== undefined && breakdown?.field !== grouping?.field)) &&
    !sameMeasures &&
    (!borders || (ascends(borders.x) && ascends(borders.y))) &&
    (!draft.categories || areCategoriesReady(draft.categories)) &&
    (!stages || (find(stages.field) !== undefined && areStagesReady(stages))) &&
    // Older detectors work without a duration; new ones say what they judge.
    (type !== "anomaly" || draft.period !== null || !isNew) &&
    (!draft.split || find(draft.split.field) !== undefined) &&
    (!ratio ||
      (other.fields.length > 0 &&
        isKnown(ratio.measure, other.fields) &&
        usable(ratio.criteria, other.fields))) &&
    isChartLimit(limit) &&
    numberOr(target, (n) => n > 0);
  const complete =
    monitor ||
    (pending.size === 0 &&
      (comparator ? parametersReady : measuresReady) &&
      (!filter || filter.fields.length > 0) &&
      (!short || short.measures.some((slot) => slots.some((item) => item.slot === slot))));
  const measureText = (shown: DashboardMeasure = measure) => {
    const field = shown.function === "count" ? undefined : find(shown.field);
    return shown.function === "count" || !field
      ? `${display.getModulePlural(module)}: ${t("dashboards.count")}`
      : t(`reports.aggregate.${shown.function}`, { field: labelOf(field) });
  };
  const autoTitle = () => {
    if (comparator) return draft.rows.map((row) => row.title).join(", ");
    const steps = find(stages?.field);
    if (steps) return `${display.getModulePlural(module)}: ${labelOf(steps)}`;
    const by = single ? undefined : find(grouping?.field);
    const across = find(breakdown?.field);
    return by
      ? t("dashboards.form.autoTitle", {
          measure: second ? `${measureText()} / ${measureText(second)}` : measureText(),
          grouping: across ? `${labelOf(by)} / ${labelOf(across)}` : labelOf(by),
        })
      : measureText();
  };
  const finished: DashboardComponent = {
    ...draft,
    title: draft.title.trim() || (complete && !monitor ? autoTitle().slice(0, 255) : ""),
    grouping: single ? null : grouping,
    compare: (type === "kpi" || type === "table") && draft.compare,
    limit: single || typeof limit !== "number" ? null : limit,
    target: type === "target" && typeof target === "number" ? target : null,
    ...(draft.categories
      ? { categories: draft.categories.map((item) => ({ ...item, name: item.name.trim() })) }
      : {}),
    ...(short
      ? {
          short: {
            ...short,
            measures: short.measures.filter((at) => slots.some((item) => item.slot === at)),
          },
        }
      : {}),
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

  const part = { draft, fields, users, onChange: update, onIncomplete };
  const conditions = simple && fields.length > 0 && (
    <CriteriaPart
      key={`criteria ${module}`}
      module={module}
      fields={fields}
      users={users}
      criteria={draft.criteria}
      onChange={(criteria, ready) => {
        onIncomplete("own", !ready);
        if (ready) update({ criteria });
      }}
    />
  );
  const periodRow = type !== "anomaly" &&
    !stage &&
    comparison?.by !== "time" &&
    comparison?.by !== "custom" && (
      <FormRow label={t("dashboards.period")}>
        <PeriodSelect
          label={t("dashboards.period")}
          emptyLabel={t("dashboards.noPeriod")}
          value={draft.period}
          onChange={(period) => update({ period })}
        />
        {simple && (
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
      </FormRow>
    );
  /** Names of the measures by their place, for shortened numbers. */
  const slotLabel = ({ slot, measure: shown }: MeasureSlot) =>
    comparator
      ? (draft.rows[slot]?.title ?? "")
      : plane
        ? t(
            slot === 0
              ? "dashboards.form.yMeasure"
              : slot === 1
                ? "dashboards.form.xMeasure"
                : "dashboards.form.size",
          )
        : type === "cohort" && slot > 1
          ? t("dashboards.form.metric", { count: slot - 1 })
          : slot === 1
            ? t("dashboards.form.againstMeasure")
            : measureText(shown);
  const styles = type === "cohort" && !elapsed ? [] : stylesOf(type);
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
            ? !isChart
              ? t("dashboards.form.addTitle", { type: typeLabel })
              : t("modules.observedFlows.addChart")
            : t("dashboards.form.editTitle")}
        </h2>
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-5">
          <div className="space-y-4 lg:col-span-3">
            <FormRow label={t("modules.observedFlows.componentName")}>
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
            </FormRow>
            {monitor && <p className="text-text-muted">{t("dashboards.form.monitorHint")}</p>}
            {simple && useReport && (
              <FormRow label={t("dashboards.form.report")}>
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
              </FormRow>
            )}
            {simple && !useReport && (
              <FormRow label={t("dashboards.form.module")}>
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
              </FormRow>
            )}
            {comparator && (
              <ComparatorFields
                draft={draft}
                own={own}
                modules={modules}
                people={people}
                roles={roles}
                actions={actions}
                measureText={(row) =>
                  `${display.getModulePlural(row.module)}, ${
                    row.measure.function === "count"
                      ? t("dashboards.count")
                      : t(`reports.function.${row.measure.function}`)
                  }`
                }
                onChange={update}
                onIncomplete={onIncomplete}
              />
            )}
            {stage && (
              <StageFields
                key={`stage ${module}`}
                draft={draft}
                fields={fields}
                dated={dated}
                onDated={setDated}
                onChange={update}
              />
            )}
            {type === "anomaly" && (
              <>
                <AnomalyFields
                  {...part}
                  key={`anomaly ${module}`}
                  second={other}
                  modules={modules}
                />
                <p className="text-sm text-text-muted">{t("dashboards.form.anomalyHint")}</p>
              </>
            )}
            {elapsed && (
              <CohortFields {...part} key={`cohort ${module}`}>
                {conditions}
              </CohortFields>
            )}
            {plane && (
              <>
                <PlaneFields {...part} key={`${module} ${type}`} />
                <GroupingFields
                  module={module}
                  fields={fields}
                  grouping={grouping}
                  onChange={(next) =>
                    update({
                      grouping: next,
                      ...(next.field === grouping?.field ? {} : { categories: undefined }),
                    })
                  }
                />
                <CategoryFields {...part} key={`category ${grouping?.field}`} />
                {sameMeasures && module && (
                  <p role="status" className="text-sm">
                    {t("dashboards.form.sameMeasures")}
                  </p>
                )}
                <p className="text-sm text-text-muted">
                  {t(type === "zone" ? "dashboards.form.zoneHint" : "dashboards.form.quadrantHint")}
                </p>
              </>
            )}
            {conversion && (
              <ConversionFields
                {...part}
                // Another module leads elsewhere.
                key={`conversion ${module}`}
                actions={actions}
              >
                {periodRow}
                {conditions}
              </ConversionFields>
            )}
            {conversion && module && (
              <>
                <FormRow label="">
                  <Checkbox
                    label={t("dashboards.conversion.classify")}
                    isSelected={grouping !== null}
                    onChange={(on) =>
                      update({
                        grouping: on ? { field: "", direction: "asc" } : null,
                        categories: undefined,
                      })
                    }
                  />
                </FormRow>
                {grouping && (
                  <>
                    <GroupingFields
                      module={module}
                      fields={fields}
                      grouping={grouping}
                      onChange={(next) =>
                        update({
                          grouping: next,
                          ...(next.field === grouping.field ? {} : { categories: undefined }),
                        })
                      }
                    />
                    <CategoryFields {...part} key={`category ${grouping.field}`} />
                  </>
                )}
              </>
            )}
            {simple && !stage && !conversion && !plane && !elapsed && type !== "anomaly" && (
              <MeasureFields
                module={module}
                fields={fields}
                measure={measure}
                onChange={(next) => update({ measure: next })}
              />
            )}
            {(isChart || breakdown) && (
              <GroupingFields
                {...(breakdown && !canStack(type) ? { label: t("dashboards.form.rows") } : {})}
                module={module}
                fields={fields}
                grouping={grouping}
                onChange={(next) => update({ grouping: next })}
              />
            )}
            {canStack(type) && (
              <FormRow label="">
                <Checkbox
                  label={t("dashboards.form.stack")}
                  isSelected={breakdown !== undefined}
                  onChange={(on) =>
                    update({ breakdown: on ? { field: "", direction: "asc" } : undefined })
                  }
                />
              </FormRow>
            )}
            {breakdown && (
              <>
                <GroupingFields
                  label={t(canStack(type) ? "dashboards.form.parts" : "dashboards.form.columns")}
                  module={module}
                  fields={fields}
                  grouping={breakdown}
                  onChange={(next) => update({ breakdown: next })}
                />
                {type === "cohort" && (
                  <p className="text-sm text-text-muted">{t("dashboards.form.cohortHint")}</p>
                )}
              </>
            )}
            {(isChart || breakdown || initial.limit !== null) && !single && (
              <OrderFields
                order={draft.order}
                grouping={grouping}
                limit={limit}
                onChange={update}
                onLimit={setLimit}
              />
            )}
            {type === "target" && (
              <FormRow label={t("dashboards.form.target")}>
                <DecimalField
                  label={t("dashboards.form.target")}
                  hideLabel
                  value={target}
                  minValue={0}
                  onChange={setTarget}
                />
              </FormRow>
            )}
            {!conversion && periodRow}
            {(type === "kpi" || type === "table") && (
              <FormRow label="">
                <Checkbox
                  label={t("dashboards.form.compare")}
                  isSelected={draft.compare}
                  onChange={(compare) => update({ compare })}
                />
              </FormRow>
            )}
            {!elapsed && !conversion && conditions}
            {slots.length > 0 && (
              <ShortNumberFields
                short={short}
                measures={slots.map((slot) => ({ slot: slot.slot, label: slotLabel(slot) }))}
                onChange={(next) => update({ short: next })}
              />
            )}
            {!monitor && (!ratio || ratio.module === module) && (
              <FilterFieldsChoice
                module={module}
                fields={fields}
                filter={filter}
                accepts={isFilterField}
                onChange={(next) => update({ filter: next })}
              />
            )}
          </div>
          <div className="lg:col-span-2">
            {isChart && (
              <select
                className={`${controlClass} mb-4 block`}
                aria-label={t("modules.observedFlows.chartType")}
                value={type}
                onChange={(event) => {
                  const next = event.target.value as DashboardComponentType;
                  update({
                    type: next,
                    breakdown:
                      next === "heatmap"
                        ? (breakdown ?? { field: "", direction: "asc" })
                        : canStack(next)
                          ? breakdown
                          : undefined,
                  });
                }}
              >
                {CHART_TYPES.map((name) => (
                  <option key={name} value={name}>
                    {t(`dashboards.types.${name}`)}
                  </option>
                ))}
              </select>
            )}
            {styles.length > 0 && (
              <select
                className={`${controlClass} mb-4 block`}
                aria-label={t("dashboards.styles.label")}
                value={draft.style ?? styles[0]}
                onChange={(event) =>
                  update(
                    withStyle(draft, event.target.value as DashboardStyle, (name) => {
                      const field = find(name);
                      return field !== undefined && isReportDate(field);
                    }),
                  )
                }
              >
                {styles.map((style) => (
                  <option key={style} value={style}>
                    {styleLabel(type, style, t)}
                  </option>
                ))}
              </select>
            )}
            <section
              aria-label={t("modules.observedFlows.chartPreview")}
              className="flex h-80 flex-col rounded border border-border p-4"
            >
              {!module && simple ? (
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
                <ComponentView component={finished} result={preview} />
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
