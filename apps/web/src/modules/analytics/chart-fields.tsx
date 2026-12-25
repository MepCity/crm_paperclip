"use client";

import type { ReportDateUnit, ReportGroup, ReportMeasure } from "@crm/core/definitions";
import {
  isReportDate,
  isReportGroupable,
  isReportNumber,
} from "@crm/core/definitions/report-fields";
import { recordCountModule } from "@crm/core/definitions/report-relations";
import type { ReportChartOrder } from "@crm/core/definitions/types";
import type { FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import type { ReactNode } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

const FUNCTIONS = ["sum", "average", "min", "max"] as const;
const UNITS: readonly ReportDateUnit[] = ["day", "week", "month", "quarter", "year"];

export function FormRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-x-5 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <span aria-hidden className="text-text-muted sm:text-right">
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-3 [&>select]:min-w-0 [&>select]:max-w-full">
        {children}
      </div>
    </div>
  );
}

/** Fields of one module by their label. */
export function useFieldChoices(module: string, fields: readonly FieldDefinition[]) {
  const display = useMetadataDisplayAdapter();
  const labelOf = (field: FieldDefinition) => display.getFieldLabel(module, field);
  return {
    labelOf,
    find: (name: string | undefined) => fields.find((field) => field.apiName === name),
    byLabel: (accepts: (field: FieldDefinition) => boolean) =>
      fields.filter(accepts).sort((a, b) => compareText(labelOf(a), labelOf(b))),
    valuesOf: (field: FieldDefinition | undefined) =>
      (field?.picklist ?? []).map((option) => ({
        id: option.storedValue,
        label: display.getPicklistOptionLabel(
          module,
          field?.apiName ?? "",
          option,
          field?.globalSet,
        ),
      })),
    options: (list: readonly FieldDefinition[]) =>
      list.map((field) => (
        <option key={field.apiName} value={field.apiName}>
          {labelOf(field)}
        </option>
      )),
  };
}

interface FieldsProps {
  module: string;
  fields: readonly FieldDefinition[];
  /** Name of the row; the first one of a form keeps the usual one. */
  label?: string;
}

export function MeasureFields({
  module,
  fields,
  label,
  measure,
  averages = true,
  moduleCounts = false,
  onChange,
}: FieldsProps & {
  measure: ReportMeasure;
  /** False where an average would mean nothing. */
  averages?: boolean;
  moduleCounts?: boolean;
  onChange(measure: ReportMeasure): void;
}) {
  const t = useUiTranslations();
  const { byLabel, options } = useFieldChoices(module, fields);
  const numeric = byLabel(isReportNumber);
  const distinct = byLabel(
    ({ apiName }) =>
      (moduleCounts && Boolean(recordCountModule(apiName))) ||
      (measure.function === "unique" && apiName === measure.field),
  );
  const choices = (name: ReportMeasure["function"]) => (name === "unique" ? distinct : numeric);
  const named = (name: string) => (label ? `${label}: ${name}` : name);
  return (
    <FormRow label={label ?? t("modules.observedFlows.measureYAxis")}>
      <select
        className={controlClass}
        aria-label={named(t("dashboards.form.function"))}
        disabled={!fields.length}
        value={measure.function}
        onChange={(event) => {
          const name = event.target.value as ReportMeasure["function"];
          const available = choices(name);
          const previous = measure.function === "count" ? null : measure.field;
          const field =
            available.find(({ apiName }) => apiName === previous)?.apiName ?? available[0]?.apiName;
          onChange(name === "count" || !field ? { function: "count" } : { function: name, field });
        }}
      >
        <option value="count">{t("dashboards.form.countOption")}</option>
        {numeric.length > 0 &&
          FUNCTIONS.filter((name) => averages || name !== "average").map((name) => (
            <option key={name} value={name}>
              {t(`reports.function.${name}`)}
            </option>
          ))}
        {distinct.length > 0 && <option value="unique">{t("reports.function.unique")}</option>}
      </select>
      {measure.function !== "count" && (
        <select
          className={controlClass}
          aria-label={named(t("dashboards.form.measureField"))}
          value={measure.field}
          onChange={(event) => onChange({ ...measure, field: event.target.value })}
        >
          {options(choices(measure.function))}
        </select>
      )}
    </FormRow>
  );
}

export function GroupingFields({
  module,
  fields,
  label,
  grouping,
  onChange,
  accepts = isReportGroupable,
  units = UNITS,
}: FieldsProps & {
  grouping: ReportGroup | null;
  onChange(grouping: ReportGroup): void;
  accepts?: (field: FieldDefinition) => boolean;
  units?: readonly ReportDateUnit[];
}) {
  const t = useUiTranslations();
  const { byLabel, find, options } = useFieldChoices(module, fields);
  const name = label ?? t("modules.observedFlows.grouping");
  const unitName = t("dashboards.form.unit");
  return (
    <FormRow label={name}>
      <select
        className={controlClass}
        aria-label={name}
        disabled={!fields.length}
        value={grouping?.field ?? ""}
        onChange={(event) => {
          const field = find(event.target.value);
          if (!field) return;
          onChange({
            field: field.apiName,
            direction: grouping?.direction ?? "asc",
            ...(isReportDate(field) ? { unit: grouping?.unit ?? "month" } : {}),
          });
        }}
      >
        <option value="" disabled>
          {t("modules.observedFlows.selectGrouping")}
        </option>
        {options(byLabel(accepts))}
      </select>
      {grouping?.unit && (
        <select
          className={controlClass}
          aria-label={label ? `${label}: ${unitName}` : unitName}
          value={grouping.unit}
          onChange={(event) =>
            onChange({ ...grouping, unit: event.target.value as ReportDateUnit })
          }
        >
          {units.map((unit) => (
            <option key={unit} value={unit}>
              {t(`reports.unit.${unit}`)}
            </option>
          ))}
        </select>
      )}
    </FormRow>
  );
}

export const isChartLimit = (limit: DecimalValue) =>
  limit === null ||
  (typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= 100);

/** Which groups come first, and how many are shown. */
export function OrderFields({
  order,
  grouping,
  limit,
  onChange,
  onLimit,
}: {
  order: ReportChartOrder;
  grouping: ReportGroup | null;
  limit: DecimalValue;
  onChange(change: { order: ReportChartOrder; grouping: ReportGroup | null }): void;
  onLimit(limit: DecimalValue): void;
}) {
  const t = useUiTranslations();
  const value = order === "group" && grouping?.direction === "desc" ? "group_desc" : order;
  return (
    <FormRow label={t("dashboards.form.order")}>
      <select
        className={controlClass}
        aria-label={t("dashboards.form.order")}
        disabled={!grouping}
        value={value}
        onChange={(event) => {
          const next = event.target.value as typeof value;
          onChange({
            order: next === "group_desc" ? "group" : next,
            grouping: grouping && {
              ...grouping,
              direction: next === "group_desc" ? "desc" : "asc",
            },
          });
        }}
      >
        {(["group", "group_desc", "value_desc", "value_asc"] as const).map((name) => (
          <option key={name} value={name}>
            {t(`dashboards.form.orders.${name}`)}
          </option>
        ))}
      </select>
      <div className="w-44">
        <DecimalField
          label={t("dashboards.form.limit")}
          description={t("dashboards.form.limitHint")}
          value={limit}
          maximumFractionDigits={0}
          minValue={1}
          maxValue={100}
          onChange={onLimit}
        />
      </div>
    </FormRow>
  );
}
