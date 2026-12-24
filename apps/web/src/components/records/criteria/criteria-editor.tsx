"use client";

import { isClosed } from "@crm/core/masking/model";
import type { FieldDefinition } from "@crm/core/records";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "./control-class";
import { type CriteriaDraft, type CriteriaRow, newRow } from "./criteria-draft";
import { CriterionRow } from "./criterion-row";
import type { ValueUser } from "./value-input";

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
  // Nothing can be found by a value somebody only sees a mask of.
  const usable = fields.filter((field) => !isClosed(field));
  const update = (id: number, patch: Partial<CriteriaRow>) =>
    onChange({
      ...draft,
      rows: draft.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    });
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
      {draft.rows.map((row, index) => (
        <CriterionRow
          key={row.id}
          module={module}
          fields={usable}
          users={users}
          row={row}
          number={index + 1}
          onChange={(patch) => update(row.id, patch)}
          onRemove={() =>
            onChange({ ...draft, rows: draft.rows.filter((other) => other.id !== row.id) })
          }
        />
      ))}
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
