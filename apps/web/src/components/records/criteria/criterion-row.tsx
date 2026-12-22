"use client";

import type { Comparator, FieldDefinition } from "@crm/core/records";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "./control-class";
import {
  type CriteriaRow,
  comparatorsFor,
  isDayField,
  isKeptValue,
  needsNoValue,
  needsRange,
} from "./criteria-draft";
import { ValueInput, type ValueUser } from "./value-input";

/** One numbered condition: field, operator and a value typed by the field. */
export function CriterionRow({
  module,
  fields,
  users,
  row,
  number,
  onChange,
  onRemove,
  removeDisabled = false,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  row: CriteriaRow;
  number: number;
  onChange: (patch: Partial<CriteriaRow>) => void;
  /** Absent when the last condition has to stay. */
  onRemove?: () => void;
  removeDisabled?: boolean;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const field = fields.find((candidate) => candidate.apiName === row.field);
  const input = field && {
    ...field,
    // Date-times are compared by day and long integers by number.
    dataType: isDayField(field)
      ? ("date" as const)
      : field.dataType === "bigint"
        ? ("integer" as const)
        : field.dataType,
  };
  const kept = field ? isKeptValue(field, row) : false;
  const comparators = field ? comparatorsFor(field) : [];
  const operatorLabel = (comparator: Comparator) =>
    t(
      (field && isDayField(field) && ["less_than", "greater_than", "equal"].includes(comparator)
        ? `criteria.dayOperators.${comparator}`
        : `criteria.operators.${comparator}`) as MessageKey,
    );
  return (
    <fieldset
      aria-label={t("criteria.condition", { count: number })}
      className="flex flex-wrap items-center gap-3"
    >
      <span className="w-5 text-right text-text-muted">{number}</span>
      <select
        aria-label={t("criteria.field", { count: number })}
        className={controlClass}
        value={row.field}
        onChange={(event) => {
          const next = fields.find((candidate) => candidate.apiName === event.target.value);
          onChange({
            field: event.target.value,
            comparator: (next && comparatorsFor(next)[0]) ?? "equal",
            value: null,
            valueTo: null,
          });
        }}
      >
        <option value="">{t("criteria.selectField")}</option>
        {row.field && !field && <option value={row.field}>{t("criteria.keptValue")}</option>}
        {fields
          .filter((candidate) => candidate === field || comparatorsFor(candidate).length > 0)
          .map((candidate) => (
            <option key={candidate.apiName} value={candidate.apiName}>
              {display.getFieldLabel(module, candidate)}
            </option>
          ))}
      </select>
      {field && (
        <select
          aria-label={t("criteria.operator", { count: number })}
          className={controlClass}
          value={row.comparator}
          onChange={(event) => {
            const comparator = event.target.value as Comparator;
            // A relative day only answers "is on".
            const reset = kept || (isDayField(field) && typeof row.value === "object");
            onChange({ comparator, ...(reset ? { value: null } : {}) });
          }}
        >
          {(comparators.includes(row.comparator)
            ? comparators
            : [row.comparator, ...comparators]
          ).map((comparator) => (
            <option key={comparator} value={comparator}>
              {operatorLabel(comparator)}
            </option>
          ))}
        </select>
      )}
      {kept && field && <span className="text-md text-text">{t("criteria.keptValue")}</span>}
      {input && !kept && !needsNoValue(row.comparator) && (
        <ValueInput
          module={module}
          field={input}
          label={t(needsRange(row.comparator) ? "criteria.from" : "criteria.value", {
            count: number,
          })}
          value={row.value}
          users={users}
          relative={row.comparator === "equal"}
          onChange={(value) => onChange({ value })}
        />
      )}
      {input && !kept && needsRange(row.comparator) && (
        <ValueInput
          module={module}
          field={input}
          label={t("criteria.to", { count: number })}
          value={row.valueTo}
          users={users}
          onChange={(valueTo) => onChange({ valueTo: valueTo as CriteriaRow["valueTo"] })}
        />
      )}
      {onRemove && (
        <Button
          variant="ghost"
          isDisabled={removeDisabled}
          aria-label={t("criteria.removeRow", { count: number })}
          onPress={onRemove}
        >
          {t("criteria.remove")}
        </Button>
      )}
    </fieldset>
  );
}
