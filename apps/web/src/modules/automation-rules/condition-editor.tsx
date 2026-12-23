"use client";

import { patternWithoutRow, patternWithRow } from "@crm/core/automation/pattern";
import { type CriteriaRow, newRow } from "@/components/records/criteria/criteria-draft";
import { CriterionRow } from "@/components/records/criteria/criterion-row";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "./controls";
import type { ConditionDraft } from "./draft";
import type { EditorChoices } from "./types";

const MAX_ROWS = 25;

/** The draft with one more, still empty row. */
export const withRow = (draft: ConditionDraft): ConditionDraft => ({
  all: false,
  rows: [...draft.rows, newRow({ join: "and", rows: draft.rows })],
  pattern: patternWithRow(draft.pattern, draft.rows.length + 1),
});

/** Numbered condition rows with the pattern that joins them. */
export function CriteriaRows({
  choices: { module, fields, users },
  draft,
  optional,
  onChange,
}: {
  choices: Pick<EditorChoices, "fields" | "users"> & { module: string };
  draft: ConditionDraft;
  /** The last row can be removed as well. */
  optional?: boolean;
  onChange: (draft: ConditionDraft) => void;
}) {
  const t = useUiTranslations();
  const update = (id: number, patch: Partial<CriteriaRow>) =>
    onChange({
      ...draft,
      rows: draft.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    });
  return (
    <>
      {draft.rows.map((row, index) => (
        <CriterionRow
          key={row.id}
          module={module}
          fields={fields}
          users={users}
          row={row}
          number={index + 1}
          onChange={(patch) => update(row.id, patch)}
          onRemove={
            optional || draft.rows.length > 1
              ? () =>
                  onChange({
                    ...draft,
                    rows: draft.rows.filter((other) => other.id !== row.id),
                    pattern: patternWithoutRow(draft.pattern, draft.rows.length - 1),
                  })
              : undefined
          }
        />
      ))}
      <Button
        variant="ghost"
        isDisabled={draft.rows.length >= MAX_ROWS}
        onPress={() => onChange(withRow(draft))}
      >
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
  );
}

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
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-6 text-md text-text">
        <legend className="mb-2 text-sm text-text-muted">{t("automation.which", { count })}</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            checked={!draft.all}
            onChange={() => onChange(draft.rows.length ? { ...draft, all: false } : withRow(draft))}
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
      {draft.all ? null : <CriteriaRows choices={choices} draft={draft} onChange={onChange} />}
    </div>
  );
}
