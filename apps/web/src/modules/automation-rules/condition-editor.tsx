"use client";

import { patternWithoutRow, patternWithRow } from "@crm/core/automation/pattern";
import type { Comparator, FieldDefinition } from "@crm/core/records";
import {
  type CriteriaRow,
  comparatorsFor,
  isDayField,
  needsNoValue,
  needsRange,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass, Labeled } from "./controls";
import type { ConditionDraft } from "./draft";
import type { EditorChoices } from "./types";

const MAX_ROWS = 25;

/** Which records a condition or a rule entry applies to, with a pattern over numbered rows. */
export function ConditionEditor({
  choices,
  draft,
  count,
  first,
  onChange,
}: {
  choices: EditorChoices;
  draft: ConditionDraft;
  count: number;
  first: boolean;
  onChange: (draft: ConditionDraft) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { module, fields, users } = choices;
  const add = () =>
    onChange({
      all: false,
      rows: [...draft.rows, newRow({ join: "and", rows: draft.rows })],
      pattern: patternWithRow(draft.pattern, draft.rows.length + 1),
    });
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
      <fieldset className="flex flex-wrap gap-6 text-md text-text">
        <legend className="mb-2 text-sm text-text-muted">{t("automation.which", { count })}</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            checked={!draft.all}
            onChange={() => (draft.rows.length ? onChange({ ...draft, all: false }) : add())}
          />
          {t("automation.matching")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            checked={draft.all}
            onChange={() => onChange({ ...draft, all: true })}
          />
          {t(first ? "automation.allRecords" : "automation.restRecords")}
        </label>
      </fieldset>
      {draft.all ? null : (
        <>
          {draft.rows.map((row, index) => {
            const number = index + 1;
            const field = fields.find((candidate) => candidate.apiName === row.field);
            const input = field && {
              ...field,
              // Date-times are compared by day.
              dataType: isDayField(field) ? ("date" as const) : field.dataType,
            };
            return (
              <fieldset
                key={row.id}
                aria-label={t("criteria.condition", { count: number })}
                className="flex flex-wrap items-center gap-3"
              >
                <span className="w-5 text-right text-text-muted">{number}</span>
                <select
                  aria-label={t("criteria.field", { count: number })}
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
                    aria-label={t("criteria.operator", { count: number })}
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
                      count: number,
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
                    label={t("criteria.to", { count: number })}
                    value={row.valueTo}
                    users={users}
                    onChange={(valueTo) => update(row.id, { valueTo })}
                  />
                )}
                {draft.rows.length > 1 && (
                  <Button
                    variant="ghost"
                    aria-label={t("criteria.removeRow", { count: number })}
                    onPress={() =>
                      onChange({
                        ...draft,
                        rows: draft.rows.filter((other) => other.id !== row.id),
                        pattern: patternWithoutRow(draft.pattern, draft.rows.length - 1),
                      })
                    }
                  >
                    {t("criteria.remove")}
                  </Button>
                )}
              </fieldset>
            );
          })}
          <Button variant="ghost" isDisabled={draft.rows.length >= MAX_ROWS} onPress={add}>
            {t("criteria.add")}
          </Button>
          {draft.rows.length > 1 && (
            <Labeled label={t("automation.pattern")}>
              <input
                className={`${controlClass} max-w-md`}
                value={draft.pattern}
                maxLength={500}
                placeholder={t("automation.patternHint")}
                onChange={(event) => onChange({ ...draft, pattern: event.target.value })}
              />
            </Labeled>
          )}
        </>
      )}
    </div>
  );
}
