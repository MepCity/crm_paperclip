"use client";

import type { Comparator, FieldDefinition } from "@crm/core/records";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "./control-class";
import {
  type CriteriaDraft,
  type CriteriaRow,
  comparatorsFor,
  isDayField,
  needsNoValue,
  needsRange,
  newRow,
} from "./criteria-draft";
import { ValueInput, type ValueUser } from "./value-input";

/** Condition rows joined by "all" or "any". Every value is typed by its field. */
export function CriteriaEditor({
  module,
  fields,
  users = [],
  draft,
  onChange,
  maxRows = 50,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  users?: readonly ValueUser[];
  draft: CriteriaDraft;
  onChange: (draft: CriteriaDraft) => void;
  maxRows?: number;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const update = (id: number, patch: Partial<CriteriaRow>) =>
    onChange({
      ...draft,
      rows: draft.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    });
  const operatorLabel = (field: FieldDefinition, comparator: Comparator) =>
    t(
      (isDayField(field) && ["less_than", "greater_than", "equal"].includes(comparator)
        ? `criteria.dayOperators.${comparator}`
        : `criteria.operators.${comparator}`) as MessageKey,
    );
  return (
    <div className="space-y-3">
      {draft.rows.length > 1 && (
        <select
          className={controlClass}
          aria-label={t("criteria.match")}
          value={draft.join}
          onChange={(event) => onChange({ ...draft, join: event.target.value as "and" | "or" })}
        >
          <option value="and">{t("criteria.all")}</option>
          <option value="or">{t("criteria.any")}</option>
        </select>
      )}
      {draft.rows.map((row, index) => {
        const count = index + 1;
        const field = fields.find((candidate) => candidate.apiName === row.field);
        const input = field && {
          ...field,
          // Date-times are compared by day.
          dataType: isDayField(field) ? ("date" as const) : field.dataType,
        };
        return (
          <fieldset
            key={row.id}
            aria-label={t("criteria.condition", { count })}
            className="flex flex-wrap items-center gap-3"
          >
            <span className="w-5 text-right text-text-muted">{count}</span>
            <select
              aria-label={t("criteria.field", { count })}
              className={controlClass}
              value={row.field}
              onChange={(event) => {
                const next = fields.find((f) => f.apiName === event.target.value);
                update(row.id, {
                  field: event.target.value,
                  comparator: (next && comparatorsFor(next)[0]) ?? "equal",
                  value: null,
                  valueTo: null,
                });
              }}
            >
              <option value="">{t("criteria.selectField")}</option>
              {fields
                .filter((candidate) => comparatorsFor(candidate).length > 0)
                .map((candidate) => (
                  <option key={candidate.apiName} value={candidate.apiName}>
                    {display.getFieldLabel(module, candidate)}
                  </option>
                ))}
            </select>
            {field && (
              <select
                aria-label={t("criteria.operator", { count })}
                className={controlClass}
                value={row.comparator}
                onChange={(event) =>
                  update(row.id, { comparator: event.target.value as Comparator })
                }
              >
                {comparatorsFor(field).map((comparator) => (
                  <option key={comparator} value={comparator}>
                    {operatorLabel(field, comparator)}
                  </option>
                ))}
              </select>
            )}
            {input && !needsNoValue(row.comparator) && (
              <ValueInput
                module={module}
                field={input}
                label={t(needsRange(row.comparator) ? "criteria.from" : "criteria.value", {
                  count,
                })}
                value={row.value}
                users={users}
                onChange={(value) => update(row.id, { value })}
              />
            )}
            {input && needsRange(row.comparator) && (
              <ValueInput
                module={module}
                field={input}
                label={t("criteria.to", { count })}
                value={row.valueTo}
                users={users}
                onChange={(valueTo) => update(row.id, { valueTo })}
              />
            )}
            <Button
              variant="ghost"
              aria-label={t("criteria.removeRow", { count })}
              onPress={() =>
                onChange({ ...draft, rows: draft.rows.filter((other) => other.id !== row.id) })
              }
            >
              {t("criteria.remove")}
            </Button>
          </fieldset>
        );
      })}
      <Button
        variant="ghost"
        isDisabled={draft.rows.length >= maxRows}
        onPress={() => onChange({ ...draft, rows: [...draft.rows, newRow(draft)] })}
      >
        {t("criteria.add")}
      </Button>
    </div>
  );
}
