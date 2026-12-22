"use client";

import {
  CriteriaPatternError,
  criteriaFromPattern,
  type FieldDefinition,
  patternWithoutRow,
  patternWithRow,
} from "@crm/core/records";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  leafFromRow,
  newRow,
  type PatternDraft,
} from "@/components/records/criteria/criteria-draft";
import { CriterionRow } from "@/components/records/criteria/criterion-row";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

/** Numbered conditions with the pattern that says how they combine. */
export function PatternEditor({
  module,
  fields,
  users,
  draft,
  maxRows,
  onChange,
  onEditingPattern,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  draft: PatternDraft;
  maxRows: number;
  onChange: (draft: PatternDraft) => void;
  /** While the pattern is open the conditions stay as they are and nothing can be saved. */
  onEditingPattern: (editing: boolean) => void;
}) {
  const t = useUiTranslations();
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<CriteriaPatternError["reason"] | null>(null);
  const editing = text !== null;
  const open = (next: string | null) => {
    setText(next);
    setProblem(null);
    onEditingPattern(next !== null);
  };
  const apply = () => {
    try {
      criteriaFromPattern(draft.rows.map(leafFromRow), text ?? "");
      onChange({ ...draft, pattern: (text ?? "").trim() });
      open(null);
    } catch (error) {
      if (!(error instanceof CriteriaPatternError)) throw error;
      setProblem(error.reason);
    }
  };
  return (
    <div className="space-y-3">
      {draft.rows.length === 0 && (
        <p className="text-sm text-text-muted">{t("common.customViews.noCriteria")}</p>
      )}
      {draft.rows.map((row, index) => (
        <CriterionRow
          key={row.id}
          module={module}
          fields={fields}
          users={users}
          row={row}
          number={index + 1}
          removeDisabled={editing}
          onChange={(patch) =>
            onChange({
              ...draft,
              rows: draft.rows.map((other) => (other === row ? { ...row, ...patch } : other)),
            })
          }
          onRemove={() =>
            onChange({
              rows: draft.rows.filter((other) => other !== row),
              pattern: patternWithoutRow(draft.pattern, draft.rows.length, index + 1),
            })
          }
        />
      ))}
      <Button
        variant="ghost"
        isDisabled={editing || draft.rows.length >= maxRows}
        onPress={() =>
          onChange({
            rows: [...draft.rows, newRow({ join: "and", rows: draft.rows })],
            pattern: patternWithRow(draft.pattern, draft.rows.length + 1),
          })
        }
      >
        {t("criteria.add")}
      </Button>
      {draft.rows.length > 1 &&
        (editing ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={t("criteria.patternInput")}
                aria-invalid={problem !== null}
                className={`${controlClass} w-80`}
                value={text}
                maxLength={500}
                placeholder={t("criteria.patternHint")}
                onChange={(event) => setText(event.target.value)}
              />
              <Button variant="secondary" onPress={apply}>
                {t("criteria.patternSave")}
              </Button>
              <Button variant="ghost" onPress={() => open(null)}>
                {t("criteria.patternCancel")}
              </Button>
            </div>
            {problem && (
              <p role="alert" className="text-sm text-danger">
                {t(`criteria.patternErrors.${problem}`)}
              </p>
            )}
          </div>
        ) : (
          <p className="flex flex-wrap items-center gap-2 text-md text-text">
            <span>
              {t("criteria.pattern")}: <span data-criteria-pattern>{draft.pattern}</span>
            </span>
            <Button variant="ghost" onPress={() => open(draft.pattern)}>
              {t("criteria.changePattern")}
            </Button>
          </p>
        ))}
    </div>
  );
}
