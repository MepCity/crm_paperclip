"use client";

import type { DashboardStages } from "@crm/core/dashboards/types";
import { isReportDate } from "@crm/core/definitions/report-fields";
import type { FieldDefinition } from "@crm/core/records";
import { MultiSelect } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { FormRow, useFieldChoices } from "./chart-fields";
import { Choice, NumberRow, type PartProps } from "./form-parts";
import { PeriodSelect } from "./period-select";

/** Picklists a way through stages can be read from. */
export const isStagePicklist = (field: FieldDefinition) =>
  field.dataType === "picklist" &&
  field.apiName !== "Tag" &&
  (field.picklist?.length ?? 0) >= 2 &&
  (field.picklist?.length ?? 0) <= 50;

const closed = (field: FieldDefinition, category: string) =>
  (field.picklist ?? []).flatMap((option) =>
    option.stage?.category === category ? [option.storedValue] : [],
  );
/** Where the picklist itself says which values win and lose, nobody has to choose them. */
export function stagesOf(field: FieldDefinition): {
  stages: DashboardStages;
  locked: boolean;
} {
  const won = closed(field, "Closed Won");
  const lost = closed(field, "Closed Lost");
  return {
    stages: { field: field.apiName, won, lost, days: 1 },
    locked: won.length + lost.length > 0,
  };
}

export function StageFields({
  draft,
  fields,
  dated,
  onDated,
  onChange,
}: Pick<PartProps, "draft" | "fields" | "onChange"> & {
  /** Whether a date field was chosen; without one there is no period. */
  dated: boolean;
  onDated(dated: boolean): void;
}) {
  const t = useUiTranslations();
  const { module, stages, style } = draft;
  const { byLabel, labelOf, find } = useFieldChoices(module, fields);
  if (!stages) return null;
  const field = find(stages.field);
  const locked = field !== undefined && stagesOf(field).locked;
  const options = (field?.picklist ?? []).map((option) => ({
    id: option.storedValue,
    label: option.displayValue,
  }));
  const set = (patch: Partial<DashboardStages>) => onChange({ stages: { ...stages, ...patch } });
  const nameOf = (value: string) => options.find(({ id }) => id === value)?.label ?? value;
  const steps = options.filter(({ id }) => ![...stages.won, ...stages.lost].includes(id));
  const { eachDays, ...common } = stages;
  return (
    <>
      <FormRow label={t("dashboards.form.stageOf")}>
        <Choice<string>
          label={t("dashboards.form.stageOf")}
          disabled={!fields.length}
          value={stages.field}
          options={[
            { id: "", label: t("dashboards.form.choosePicklist"), disabled: true },
            ...byLabel(isStagePicklist).map((item) => ({
              id: item.apiName,
              label: labelOf(item),
            })),
          ]}
          onChange={(name) => {
            const chosen = find(name);
            if (chosen) onChange({ stages: stagesOf(chosen).stages });
          }}
        />
      </FormRow>
      <FormRow label={t("dashboards.form.stageDate")}>
        <Choice<string>
          label={t("dashboards.form.stageDate")}
          disabled={!fields.length}
          value={dated ? draft.dateField : "none"}
          options={[
            { id: "none", label: t("dashboards.form.noStageDate") },
            ...byLabel(isReportDate).map((item) => ({ id: item.apiName, label: labelOf(item) })),
          ]}
          onChange={(name) => {
            onDated(name !== "none");
            onChange(name === "none" ? { period: null } : { dateField: name });
          }}
        />
        <fieldset disabled={!dated} className="contents">
          <PeriodSelect
            key={String(dated)}
            label={t("dashboards.period")}
            emptyLabel={t("dashboards.noPeriod")}
            value={draft.period}
            onChange={(period) => onChange({ period })}
          />
        </fieldset>
      </FormRow>
      {(["won", "lost"] as const).map((end) => {
        const name = t(`dashboards.form.${end}`);
        return (
          <FormRow key={end} label={name}>
            {locked ? (
              <span>
                {t(end === "won" ? "dashboards.form.lockedWon" : "dashboards.form.lockedLost", {
                  names: stages[end].map(nameOf).join(", "),
                })}
              </span>
            ) : (
              <MultiSelect
                label={name}
                placeholder={t("dashboards.form.chooseValues")}
                disabled={!field}
                options={options.filter(
                  ({ id }) => !stages[end === "won" ? "lost" : "won"].includes(id),
                )}
                value={stages[end]}
                onChange={(values) => set({ [end]: values })}
              />
            )}
          </FormRow>
        );
      })}
      {style !== "basic" && (
        <FormRow label={t("dashboards.form.stalledAfter")}>
          <Choice
            label={t("dashboards.form.stalledAfter")}
            value={eachDays ? "each" : "common"}
            options={[
              { id: "common", label: t("dashboards.form.daysCommon") },
              { id: "each", label: t("dashboards.form.daysEach") },
            ]}
            onChange={(value) =>
              onChange({
                stages:
                  value === "each"
                    ? {
                        ...common,
                        eachDays: Object.fromEntries(steps.map(({ id }) => [id, common.days])),
                      }
                    : common,
              })
            }
          />
          {!eachDays && (
            <NumberRow
              label={t("dashboards.form.daysOf", { stage: t("dashboards.form.daysCommon") })}
              whole
              min={1}
              max={3650}
              value={stages.days}
              onChange={(days) => set({ days: days ?? Number.NaN })}
            />
          )}
          {eachDays &&
            steps.map(({ id, label }) => (
              <NumberRow
                key={id}
                label={t("dashboards.form.daysOf", { stage: label })}
                whole
                min={1}
                max={3650}
                value={eachDays[id] ?? stages.days}
                onChange={(days) => set({ eachDays: { ...eachDays, [id]: days ?? Number.NaN } })}
              />
            ))}
        </FormRow>
      )}
      <p className="text-sm text-text-muted">{t("dashboards.form.stageHint")}</p>
    </>
  );
}
