"use client";

import {
  COHORT_PERIODS,
  type DashboardElapsed,
  type DashboardMetric,
} from "@crm/core/dashboards/types";
import { isReportDate, isReportGroupable } from "@crm/core/definitions/report-fields";
import { REPORT_DATE_UNITS } from "@crm/core/definitions/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { FormRow, GroupingFields, MeasureFields, useFieldChoices } from "./chart-fields";
import { Choice, CriteriaPart, type PartProps, useRowKeys } from "./form-parts";
import { CategoryFields } from "./plane-fields";

const MAX_METRICS = 5;

export function CohortFields({
  draft,
  fields,
  users,
  onChange,
  onIncomplete,
  children,
}: PartProps & {
  /** The conditions of the first number. */
  children: React.ReactNode;
}) {
  const t = useUiTranslations();
  const { module, elapsed, against, metrics = [], style } = draft;
  const { byLabel, labelOf } = useFieldChoices(module, fields);
  const rows = useRowKeys(metrics.length);
  if (!elapsed) return null;
  const setElapsed = (patch: Partial<DashboardElapsed>) =>
    onChange({ elapsed: { ...elapsed, ...patch } });
  const dates = byLabel(isReportDate).map((field) => ({
    id: field.apiName,
    label: labelOf(field),
  }));
  const counts = Array.from({ length: COHORT_PERIODS }, (_, index) => String(index + 1));
  const part = (
    key: string,
    name: string,
    metric: DashboardMetric,
    change: (metric: DashboardMetric) => void,
  ) => (
    <>
      <MeasureFields
        label={name}
        module={module}
        fields={fields}
        measure={metric.measure}
        onChange={(measure) => change({ ...metric, measure })}
      />
      <CriteriaPart
        name={name}
        module={module}
        fields={fields}
        users={users}
        criteria={metric.criteria}
        onChange={(criteria, complete) => {
          onIncomplete(key, !complete);
          if (complete) change({ ...metric, criteria });
        }}
      />
    </>
  );
  return (
    <>
      <GroupingFields
        label={t("dashboards.form.analysisFor")}
        module={module}
        fields={fields}
        grouping={draft.grouping}
        accepts={(field) =>
          isReportGroupable(field) &&
          (style === "basic" ? isReportDate(field) : style !== "standard" || !isReportDate(field))
        }
        onChange={(grouping) =>
          onChange({
            grouping,
            ...(grouping.field === draft.grouping?.field ? {} : { categories: undefined }),
          })
        }
      />
      <CategoryFields
        key={draft.grouping?.field}
        draft={draft}
        fields={fields}
        onChange={onChange}
      />
      <MeasureFields
        label={t("dashboards.form.cohortData")}
        module={module}
        fields={fields}
        measure={draft.measure}
        onChange={(measure) => onChange({ measure })}
      />
      {children}
      <FormRow label="">
        <Checkbox
          label={t("dashboards.form.against")}
          isSelected={against !== undefined}
          isDisabled={!fields.length}
          onChange={(on) => {
            onIncomplete("against", false);
            onChange({
              against: on ? { measure: { function: "count" }, criteria: null } : undefined,
            });
          }}
        />
      </FormRow>
      {against && (
        <div className="space-y-3 rounded border border-border p-4">
          {part("against", t("dashboards.form.againstMeasure"), against, (next) =>
            onChange({ against: next }),
          )}
        </div>
      )}
      <FormRow label={t("dashboards.form.durationFrom")}>
        {(["from", "to"] as const).map((end) => (
          <Choice<string>
            key={end}
            label={t(
              end === "from" ? "dashboards.form.durationFrom" : "dashboards.form.durationTo",
            )}
            disabled={!fields.length}
            value={elapsed[end]}
            options={[
              { id: "", label: t("criteria.selectField"), disabled: true },
              ...dates.map((date) => ({
                ...date,
                disabled: date.id === elapsed[end === "from" ? "to" : "from"],
              })),
            ]}
            onChange={(field) => setElapsed({ [end]: field })}
          />
        ))}
      </FormRow>
      <FormRow label={t("dashboards.form.durationUnit")}>
        <Choice
          label={t("dashboards.form.durationUnit")}
          value={elapsed.unit}
          options={REPORT_DATE_UNITS.map((id) => ({ id, label: t(`reports.unit.${id}`) }))}
          onChange={(unit) => setElapsed({ unit })}
        />
      </FormRow>
      <FormRow label={t("dashboards.form.coverage")}>
        <Choice<string>
          label={t("dashboards.form.coverageFrom")}
          value={String(elapsed.first)}
          options={counts.map((id) => ({ id, label: id, disabled: Number(id) > elapsed.last }))}
          onChange={(first) => setElapsed({ first: Number(first) })}
        />
        <span aria-hidden>–</span>
        <Choice<string>
          label={t("dashboards.form.coverageTo")}
          value={String(elapsed.last)}
          options={counts.map((id) => ({ id, label: id, disabled: Number(id) < elapsed.first }))}
          onChange={(last) => setElapsed({ last: Number(last) })}
        />
      </FormRow>
      <p className="text-sm text-text-muted">{t("dashboards.form.durationHint")}</p>
      {style === "advanced" && (
        <>
          {metrics.map((metric, index) => {
            const count = index + 1;
            const key = `metric ${rows.keys[index]}`;
            return (
              <div key={key} className="space-y-3 rounded border border-border p-4">
                {part(key, t("dashboards.form.metric", { count }), metric, (next) =>
                  onChange({ metrics: metrics.map((old, at) => (at === index ? next : old)) }),
                )}
                <Button
                  variant="ghost"
                  size="compact"
                  onPress={() => {
                    onIncomplete(key, false);
                    rows.remove(index);
                    const left = metrics.filter((_, at) => at !== index);
                    // The first two places belong to the numbers of the cells.
                    const slot = index + 2;
                    const { short } = draft;
                    onChange({
                      metrics: left.length ? left : undefined,
                      ...(short
                        ? {
                            short: {
                              ...short,
                              measures: short.measures
                                .filter((at) => at !== slot)
                                .map((at) => (at > slot ? at - 1 : at)),
                            },
                          }
                        : {}),
                    });
                  }}
                >
                  {t("dashboards.form.removeMetric", { count })}
                </Button>
              </div>
            );
          })}
          <FormRow label="">
            <Button
              variant="ghost"
              size="compact"
              isDisabled={!fields.length || metrics.length >= MAX_METRICS}
              onPress={() => {
                rows.add();
                onChange({
                  metrics: [...metrics, { measure: { function: "count" }, criteria: null }],
                });
              }}
            >
              + {t("dashboards.form.addMetric")}
            </Button>
          </FormRow>
        </>
      )}
    </>
  );
}
