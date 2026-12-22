"use client";

import { isRuleWritable } from "@crm/core/automation/model";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { controlClass } from "@/components/records/criteria/control-class";
import { ValueInput } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ApproverOptions } from "./types";

export type UpdateDraft = { id: number; field: string; value: FieldValue };

/** The fields a decision sets, each with a value of the field's own type. */
export function FieldUpdatesEditor({
  title,
  module,
  fields,
  users,
  updates,
  onChange,
}: {
  title: string;
  module: string;
  fields: readonly FieldDefinition[];
  users: ApproverOptions["users"];
  updates: readonly UpdateDraft[];
  onChange: (updates: UpdateDraft[]) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const patch = (id: number, next: Partial<UpdateDraft>) =>
    onChange(updates.map((update) => (update.id === id ? { ...update, ...next } : update)));
  return (
    <fieldset aria-label={title} className="space-y-3">
      <h3 className="text-md font-semibold text-text">{title}</h3>
      {updates.length === 0 && (
        <p className="text-sm text-text-muted">{t("approvals.form.noUpdates")}</p>
      )}
      {updates.map((update, index) => {
        const count = index + 1;
        const field = fields.find((candidate) => candidate.apiName === update.field);
        return (
          <div key={update.id} className="flex flex-wrap items-center gap-3">
            <select
              aria-label={t("approvals.form.updateField", { count })}
              className={controlClass}
              value={update.field}
              onChange={(event) => patch(update.id, { field: event.target.value, value: null })}
            >
              <option value="">{t("criteria.selectField")}</option>
              {fields
                .filter(
                  (candidate) =>
                    candidate.apiName === update.field ||
                    (isRuleWritable(candidate) &&
                      !updates.some((other) => other.field === candidate.apiName)),
                )
                .map((candidate) => (
                  <option key={candidate.apiName} value={candidate.apiName}>
                    {display.getFieldLabel(module, candidate)}
                  </option>
                ))}
            </select>
            {field && (
              <ValueInput
                module={module}
                field={field}
                label={t("approvals.form.updateValue", { count })}
                value={update.value}
                users={users}
                onChange={(value) => patch(update.id, { value })}
              />
            )}
            <Button
              variant="ghost"
              aria-label={t("approvals.form.removeUpdate", { count })}
              onPress={() => onChange(updates.filter((other) => other.id !== update.id))}
            >
              {t("criteria.remove")}
            </Button>
          </div>
        );
      })}
      <Button
        variant="secondary"
        size="compact"
        isDisabled={updates.length >= 20}
        onPress={() =>
          onChange([
            ...updates,
            { id: Math.max(0, ...updates.map((u) => u.id)) + 1, field: "", value: null },
          ])
        }
      >
        {t("approvals.form.addUpdate")}
      </Button>
    </fieldset>
  );
}
