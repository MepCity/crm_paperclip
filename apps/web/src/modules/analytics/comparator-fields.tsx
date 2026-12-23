"use client";

import type { DashboardComparison, DashboardMonitorRow } from "@crm/core/dashboards/types";
import { isReportDate } from "@crm/core/definitions/report-fields";
import { COMPARED_DATE_UNITS, type ReportDateUnit } from "@crm/core/definitions/types";
import {
  CALENDAR_FISCAL_YEAR,
  fiscalSpan,
  fiscalSpanOf,
  isRecordDay,
  zonedDay,
} from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { useState } from "react";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FormRow, MeasureFields, useFieldChoices } from "./chart-fields";
import { storedDay } from "./comparisons";
import {
  Choice,
  CriteriaPart,
  type ModuleFields,
  type PartProps,
  useModuleFields,
} from "./form-parts";
import { dayRange, periodName } from "./labels";
import type { DashboardActions, ShareSubjects } from "./port";

const FIRST_YEAR = 2005;
const MAX_PARAMETERS = 20;
const DAY: FieldDefinition = {
  apiName: "period",
  label: "",
  dataType: "date",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
};
export const newComparison = (by: DashboardComparison["by"]): DashboardComparison =>
  by === "time"
    ? { by, unit: "month", values: [] }
    : by === "picklist"
      ? { by, field: "", values: [] }
      : by === "custom"
        ? { by, values: [] }
        : { by, values: [] };

/** Days typed one after the other, kept as the periods they lie in. */
function PeriodList({
  comparison,
  onChange,
}: {
  comparison: Extract<DashboardComparison, { by: "time" | "custom" }>;
  onChange(comparison: DashboardComparison): void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [days, setDays] = useState<{ from: string | null; to: string | null }>({
    from: null,
    to: null,
  });
  const day = (value: unknown) => (typeof value === "string" && isRecordDay(value) ? value : null);
  const input = (end: "from" | "to", label: string) => (
    <ValueInput
      module=""
      field={DAY}
      label={label}
      users={[]}
      value={days[end]}
      onChange={(value) => setDays({ ...days, [end]: day(value) })}
    />
  );
  const names =
    comparison.by === "time"
      ? comparison.values.map((value) => periodName(value, comparison.unit, t, display, format))
      : comparison.values.map((range) => dayRange(range, t, format));
  const { from, to } = days;
  const ready =
    comparison.by === "time" ? from !== null : from !== null && to !== null && from <= to;
  const add = () => {
    if (!from) return;
    if (comparison.by === "time") {
      const start = storedDay(from, comparison.unit, format.fiscalYear);
      onChange({
        ...comparison,
        values: [...new Set([...comparison.values, start])].sort(),
      });
    } else if (to) onChange({ ...comparison, values: [...comparison.values, { from, to }] });
    setDays({ from: null, to: null });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {comparison.by === "time" ? (
          input("from", t("dashboards.form.periodDay"))
        ) : (
          <>
            {input("from", t("dashboards.from"))}
            {input("to", t("dashboards.to"))}
          </>
        )}
        <Button variant="secondary" size="compact" isDisabled={!ready} onPress={add}>
          {t("dashboards.form.addPeriod")}
        </Button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {names.map((name, index) => (
          <li
            key={JSON.stringify(comparison.values[index])}
            className="rounded border border-border px-2 py-1"
          >
            {name}{" "}
            <button
              type="button"
              aria-label={t("dashboards.form.removePeriod", { name })}
              onClick={() =>
                onChange({
                  ...comparison,
                  values: comparison.values.filter((_, at) => at !== index),
                } as DashboardComparison)
              }
            >
              <Icons.close className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ParameterForm({
  initial,
  modules,
  fixedModule,
  dated,
  actions,
  onDone,
  onCancel,
}: {
  initial: DashboardMonitorRow;
  modules: readonly string[];
  /** Comparing picklist values only makes sense for records that have the picklist. */
  fixedModule: string | null;
  /** The date decides which period a record belongs to. */
  dated: boolean;
  actions: Pick<DashboardActions, "fields">;
  onDone(row: DashboardMonitorRow): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [row, setRow] = useState(initial);
  const [incomplete, setIncomplete] = useState(false);
  const { fields, users, status } = useModuleFields(actions, row.module);
  const { byLabel, labelOf } = useFieldChoices(row.module, fields);
  const update = (patch: Partial<DashboardMonitorRow>) => setRow({ ...row, ...patch });
  const dateLabel = t(dated ? "dashboards.form.relatedDate" : "dashboards.form.dateField");
  return (
    <section
      aria-label={t("dashboards.form.metricLabel")}
      className="space-y-3 rounded border border-border p-4"
    >
      <FormRow label={t("dashboards.form.parameterName")}>
        <div className="w-full">
          <TextField
            label={t("dashboards.form.parameterName")}
            hideLabel
            autoFocus
            maxLength={255}
            value={row.title}
            onChange={(title) => update({ title })}
          />
        </div>
      </FormRow>
      <FormRow label={t("dashboards.form.module")}>
        <Choice<string>
          label={t("dashboards.form.module")}
          disabled={fixedModule !== null}
          value={row.module}
          options={[
            { id: "", label: t("modules.observedFlows.selectModule"), disabled: true },
            ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
          ]}
          onChange={(module) => {
            setIncomplete(false);
            update({
              module,
              criteria: null,
              measure: { function: "count" },
              dateField: "Created_Time",
            });
          }}
        />
      </FormRow>
      <MeasureFields
        module={row.module}
        fields={fields}
        measure={row.measure}
        onChange={(measure) => update({ measure })}
      />
      <FormRow label={dateLabel}>
        <Choice<string>
          label={dateLabel}
          disabled={!fields.length}
          value={row.dateField}
          options={byLabel(isReportDate).map((field) => ({
            id: field.apiName,
            label: labelOf(field),
          }))}
          onChange={(dateField) => update({ dateField })}
        />
      </FormRow>
      <CriteriaPart
        key={row.module}
        name={t("dashboards.form.metricLabel")}
        module={row.module}
        fields={fields}
        users={users}
        criteria={row.criteria}
        onChange={(criteria, complete) => {
          setIncomplete(!complete);
          if (complete) update({ criteria });
        }}
      />
      {status === "error" && (
        <p role="alert" className="text-danger">
          {t("dashboards.errors.unavailable")}
        </p>
      )}
      <div className="flex gap-3">
        <Button variant="secondary" size="compact" onPress={onCancel}>
          {t("modules.observedFlows.cancel")}
        </Button>
        <Button
          size="compact"
          isDisabled={!row.title.trim() || !fields.length || incomplete}
          onPress={() => onDone({ ...row, title: row.title.trim() })}
        >
          {t("dashboards.form.parameterDone")}
        </Button>
      </div>
    </section>
  );
}

export function ComparatorFields({
  draft,
  own,
  modules,
  people,
  roles,
  actions,
  measureText,
  onChange,
  onIncomplete,
}: Omit<PartProps, "fields" | "users"> & {
  /** Fields of the module whose picklist is compared. */
  own: ModuleFields;
  modules: readonly string[];
  people: ShareSubjects["users"];
  roles: ShareSubjects["roles"];
  actions: Pick<DashboardActions, "fields">;
  measureText(row: DashboardMonitorRow): string;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const comparison = draft.comparison ?? newComparison("users");
  const { rows, module } = draft;
  const [open, setOpen] = useState<number | null>(null);
  const { byLabel, labelOf, find } = useFieldChoices(module, own.fields);
  const set = (next: DashboardComparison, patch: Parameters<typeof onChange>[0] = {}) =>
    onChange({ comparison: next, ...patch });
  const edit = (index: number | null) => {
    setOpen(index);
    onIncomplete("parameter", index !== null);
  };
  const picklist = comparison.by === "picklist";
  const dated = comparison.by === "time" || comparison.by === "custom";
  const format = useFormat();
  const fiscalYear = format.fiscalYear ?? CALENDAR_FISCAL_YEAR;
  const yearly =
    comparison.by === "time" && (comparison.unit === "year" || comparison.unit === "calendar_year")
      ? comparison.unit
      : null;
  const today = zonedDay(new Date(), format.timeZone);
  const thisYear =
    yearly === "year" ? fiscalSpanOf(fiscalYear, "year", today).year : Number(today.slice(0, 4));
  const lists = { users: people, roles };
  const chosen = picklist ? find(comparison.field) : undefined;
  return (
    <>
      <FormRow label={t("dashboards.form.compareAmong")}>
        <Choice
          label={t("dashboards.form.compareAmong")}
          value={comparison.by}
          options={(["users", "roles", "time", "custom", "picklist"] as const).map((id) => ({
            id,
            label: t(`dashboards.form.among.${id}`),
          }))}
          onChange={(by) => {
            edit(null);
            // Records of other modules do not have the picklist.
            set(
              newComparison(by),
              by === "picklist" || picklist ? { module: "", rows: [], filter: undefined } : {},
            );
          }}
        />
        {picklist && (
          <Choice<string>
            label={t("dashboards.form.module")}
            value={module}
            options={[
              { id: "", label: t("modules.observedFlows.selectModule"), disabled: true },
              ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
            ]}
            onChange={(next) => {
              edit(null);
              set(newComparison("picklist"), { module: next, rows: [], filter: undefined });
            }}
          />
        )}
        {picklist && (
          <Choice<string>
            label={t("dashboards.form.picklist")}
            disabled={!own.fields.length}
            value={comparison.field}
            options={[
              { id: "", label: t("dashboards.form.choosePicklist"), disabled: true },
              ...byLabel((field) => field.dataType === "picklist").map((field) => ({
                id: field.apiName,
                label: labelOf(field),
              })),
            ]}
            onChange={(field) => set({ by: "picklist", field, values: [] })}
          />
        )}
        {comparison.by === "time" && (
          <Choice<ReportDateUnit>
            label={t("dashboards.form.timeUnit")}
            value={comparison.unit}
            options={COMPARED_DATE_UNITS.map((id) => ({
              id,
              label: t(`dashboards.form.timeUnits.${id}`),
            }))}
            onChange={(unit) => set({ by: "time", unit, values: [] })}
          />
        )}
      </FormRow>
      <FormRow label="">
        {(comparison.by === "users" || comparison.by === "roles" || chosen) && (
          <MultiSelect
            label={t("dashboards.form.chooseCompared")}
            placeholder={t("dashboards.form.chooseCompared")}
            options={
              comparison.by === "users" || comparison.by === "roles"
                ? lists[comparison.by].map(({ id, name }) => ({ id, label: name }))
                : (chosen?.picklist ?? []).map((option) => ({
                    id: option.storedValue,
                    label: option.displayValue,
                  }))
            }
            value={comparison.values as readonly string[]}
            onChange={(values) => set({ ...comparison, values } as DashboardComparison)}
          />
        )}
        {comparison.by === "time" && yearly ? (
          <MultiSelect
            label={t("dashboards.form.years")}
            placeholder={t("dashboards.form.years")}
            options={Array.from({ length: thisYear + 1 - FIRST_YEAR + 1 }, (_, index) => {
              const year = FIRST_YEAR + index;
              const day =
                yearly === "year" ? fiscalSpan(fiscalYear, "year", year, 1).from : `${year}-01-01`;
              return {
                id: storedDay(day, yearly, fiscalYear),
                label: periodName(day, yearly, t, display, format),
              };
            })}
            // Days chosen before a change of the fiscal year stand for the periods they lie in now.
            value={[...new Set(comparison.values.map((day) => storedDay(day, yearly, fiscalYear)))]}
            onChange={(values) => set({ ...comparison, values: values.sort() })}
          />
        ) : (
          (comparison.by === "time" || comparison.by === "custom") && (
            <PeriodList
              key={comparison.by === "time" ? comparison.unit : comparison.by}
              comparison={comparison}
              onChange={set}
            />
          )
        )}
      </FormRow>
      {rows.length > 0 && (
        <FormRow label={t("dashboards.form.parameters")}>
          <ul className="w-full space-y-2" aria-label={t("dashboards.form.parameters")}>
            {rows.map((row, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: two parameters may be alike.
                key={index}
                className="flex items-center gap-2 rounded border border-border px-3 py-1"
              >
                <span className="min-w-0 flex-1 truncate">
                  <strong>{row.title}</strong> · {measureText(row)}
                </span>
                <Button
                  variant="ghost"
                  size="compact"
                  isDisabled={open !== null}
                  aria-label={t("dashboards.form.editParameter", { name: row.title })}
                  onPress={() => edit(index)}
                >
                  {t("dashboards.card.edit")}
                </Button>
                <Button
                  variant="ghost"
                  size="compact"
                  isDisabled={open !== null}
                  aria-label={t("dashboards.form.removeParameter", { name: row.title })}
                  onPress={() => onChange({ rows: rows.filter((_, at) => at !== index) })}
                >
                  {t("dashboards.card.delete")}
                </Button>
              </li>
            ))}
          </ul>
        </FormRow>
      )}
      {open !== null ? (
        <ParameterForm
          key={open}
          initial={
            rows[open] ?? {
              title: "",
              module: picklist ? module : "",
              measure: { function: "count" },
              dateField: "Created_Time",
              criteria: null,
            }
          }
          modules={modules}
          fixedModule={picklist ? module : null}
          dated={dated}
          actions={actions}
          onCancel={() => edit(null)}
          onDone={(row) => {
            const next = rows[open]
              ? rows.map((old, at) => (at === open ? row : old))
              : [...rows, row];
            const same = next.every((item) => item.module === next[0]?.module);
            onChange({
              rows: next,
              ...(picklist ? {} : { module: next[0]?.module ?? "" }),
              // A filter needs fields that every parameter has.
              ...(same ? {} : { filter: undefined }),
            });
            edit(null);
          }}
        />
      ) : (
        <FormRow label="">
          <Button
            variant="secondary"
            size="compact"
            isDisabled={comparison.values.length < 2 || rows.length >= MAX_PARAMETERS}
            onPress={() => edit(rows.length)}
          >
            +{" "}
            {t(rows.length ? "dashboards.form.addParameter" : "dashboards.form.addFirstParameter")}
          </Button>
        </FormRow>
      )}
    </>
  );
}
