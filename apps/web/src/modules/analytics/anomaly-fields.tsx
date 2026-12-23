"use client";

import type { DashboardPeriod, DashboardQuery } from "@crm/core/dashboards/types";
import type { ReportDateUnit } from "@crm/core/definitions";
import { isReportDate } from "@crm/core/definitions/report-fields";
import { useEffect } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FormRow, GroupingFields, MeasureFields, useFieldChoices } from "./chart-fields";
import {
  Choice,
  CriteriaPart,
  IncreaseChoice,
  type ModuleFields,
  type PartProps,
} from "./form-parts";
import { periodLabel } from "./labels";

export const ANOMALY_PERIODS = [
  "this_week",
  "this_month",
  "this_quarter",
  "this_year",
  "last_30_days",
  "last_365_days",
] as const;
const FREQUENCIES = ["day", "week", "month"] as const;

/** The duration of an anomaly detector; an older one may hold another period, which stays. */
export function DurationChoice({
  value,
  label,
  daily,
  onChange,
}: {
  value: DashboardPeriod | null;
  label: string;
  /** Every day of a year would be too many points. */
  daily: boolean;
  onChange(period: DashboardPeriod): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const known = (ANOMALY_PERIODS as readonly unknown[]).includes(value);
  return (
    <Choice<string>
      label={label}
      value={value === null ? "" : known ? (value as string) : "kept"}
      options={[
        { id: "", label: t("dashboards.form.chooseDuration"), disabled: true },
        ...(value !== null && !known ? [{ id: "kept", label: periodLabel(value, t, format) }] : []),
        ...ANOMALY_PERIODS.map((id) => ({
          id,
          label: t(`dashboards.periods.${id}`),
          disabled: id === "this_year" && daily,
        })),
      ]}
      onChange={(next) => next !== "kept" && onChange(next as (typeof ANOMALY_PERIODS)[number])}
    />
  );
}

export function AnomalyFields({
  draft,
  fields,
  second,
  modules,
  onChange,
  onIncomplete,
}: PartProps & {
  /** Fields of the module of the second measure. */
  second: ModuleFields;
  modules: readonly string[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { module, grouping, ratio, split, period } = draft;
  const unit = grouping?.unit;
  const { byLabel, labelOf } = useFieldChoices(module, fields);
  const dates = (of: string, list: PartProps["fields"]) =>
    list
      .filter(isReportDate)
      .map((field) => ({ id: field.apiName, label: display.getFieldLabel(of, field) }));
  const setRatio = (patch: Partial<DashboardQuery>) =>
    ratio && onChange({ ratio: { ...ratio, ...patch } });
  // Conditions of a second measure that is gone do not hold anything back.
  const withRatio = ratio !== undefined;
  useEffect(() => {
    if (!withRatio) onIncomplete("ratio", false);
  }, [withRatio, onIncomplete]);
  return (
    <>
      <MeasureFields
        module={module}
        fields={fields}
        measure={draft.measure}
        averages={!ratio}
        onChange={(measure) => onChange({ measure })}
      />
      <FormRow label={t("dashboards.form.anomalyDate")}>
        <Choice<string>
          label={t("dashboards.form.anomalyDate")}
          disabled={!fields.length}
          value={draft.dateField}
          options={byLabel(isReportDate).map((field) => ({
            id: field.apiName,
            label: labelOf(field),
          }))}
          onChange={(field) =>
            onChange({
              dateField: field,
              grouping: { field, direction: "asc", unit: unit ?? "month" },
            })
          }
        />
      </FormRow>
      <FormRow label="">
        <Checkbox
          label={t("dashboards.form.ratio")}
          isSelected={withRatio}
          isDisabled={!fields.length}
          onChange={(on) =>
            onChange({
              ratio: on
                ? {
                    module,
                    measure: { function: "count" },
                    dateField: draft.dateField,
                    criteria: null,
                  }
                : undefined,
              ...(on ? { split: undefined } : {}),
              ...(on && draft.measure.function === "average"
                ? { measure: { function: "count" } }
                : {}),
            })
          }
        />
        {ratio && <span className="text-sm text-text-muted">{t("dashboards.form.ratioHint")}</span>}
      </FormRow>
      {ratio && (
        <div className="space-y-3 rounded border border-border p-4">
          <FormRow label={t("dashboards.form.ratioModule")}>
            <Choice<string>
              label={t("dashboards.form.ratioModule")}
              value={ratio.module}
              options={modules.map((id) => ({ id, label: display.getModulePlural(id) }))}
              onChange={(next) =>
                onChange({
                  ratio: {
                    module: next,
                    measure: { function: "count" },
                    dateField: "Created_Time",
                    criteria: null,
                  },
                })
              }
            />
          </FormRow>
          <MeasureFields
            label={t("dashboards.form.ratioMeasure")}
            module={ratio.module}
            fields={second.fields}
            measure={ratio.measure}
            averages={false}
            onChange={(measure) => setRatio({ measure })}
          />
          <FormRow label={t("dashboards.form.ratioDate")}>
            <Choice<string>
              label={t("dashboards.form.ratioDate")}
              disabled={!second.fields.length}
              value={ratio.dateField}
              options={dates(ratio.module, second.fields)}
              onChange={(dateField) => setRatio({ dateField })}
            />
          </FormRow>
          <CriteriaPart
            key={ratio.module}
            name={t("dashboards.form.ratioMeasure")}
            module={ratio.module}
            fields={second.fields}
            users={second.users}
            criteria={ratio.criteria}
            onChange={(criteria, complete) => {
              onIncomplete("ratio", !complete);
              if (complete) setRatio({ criteria });
            }}
          />
        </div>
      )}
      <FormRow label={t("dashboards.form.duration")}>
        <DurationChoice
          label={t("dashboards.form.duration")}
          value={period}
          daily={unit === "day"}
          onChange={(next) => onChange({ period: next })}
        />
      </FormRow>
      <FormRow label={t("dashboards.form.frequency")}>
        <Choice<ReportDateUnit>
          label={t("dashboards.form.frequency")}
          disabled={!grouping}
          value={unit ?? ""}
          options={[
            ...FREQUENCIES.map((id) => ({
              id,
              label: t(`dashboards.form.timeUnits.${id}`),
              disabled: id === "day" && period === "this_year",
            })),
            // Older detectors also know quarters and years.
            ...(unit === "quarter" || unit === "year"
              ? [{ id: unit, label: t(`dashboards.form.timeUnits.${unit}`) }]
              : []),
          ]}
          onChange={(next) => grouping && onChange({ grouping: { ...grouping, unit: next } })}
        />
      </FormRow>
      <FormRow label={t("dashboards.form.purpose")}>
        <span aria-hidden className="text-text-muted">
          {t("dashboards.form.increase")}
        </span>
        <IncreaseChoice
          label={t("dashboards.form.purpose")}
          less={draft.lessIsBetter?.includes("y") ?? false}
          onChange={(less) => onChange({ lessIsBetter: less ? ["y"] : undefined })}
        />
      </FormRow>
      {!ratio && (
        <FormRow label="">
          <Checkbox
            label={t("dashboards.form.useSplit")}
            isSelected={split !== undefined}
            isDisabled={!fields.length}
            onChange={(on) => {
              const [first] = byLabel((field) => field.dataType === "picklist");
              onChange({
                split: on && first ? { field: first.apiName, direction: "asc" } : undefined,
              });
            }}
          />
        </FormRow>
      )}
      {split && (
        <GroupingFields
          label={t("dashboards.form.splitBy")}
          module={module}
          fields={fields}
          grouping={split}
          accepts={(field) =>
            field.dataType === "picklist" ||
            field.dataType === "currency" ||
            (isReportDate(field) && field.apiName !== draft.dateField)
          }
          onChange={(next) => onChange({ split: next })}
        />
      )}
    </>
  );
}
