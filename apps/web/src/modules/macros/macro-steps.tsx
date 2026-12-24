"use client";

import type { FieldDefinition } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ShownAction } from "./port";

/** What a macro does, one sentence per action, with what stands in the way of the reader. */
export function MacroSteps({ module, steps }: { module: string; steps: readonly ShownAction[] }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const choice = (field: FieldDefinition | null, value: string | null) => {
    if (value === null) return null;
    const option = field?.picklist?.find(({ storedValue }) => storedValue === value);
    return field && option
      ? display.getPicklistOptionLabel("Tasks", field.apiName, option, field.globalSet)
      : value;
  };
  const sentence = (step: ShownAction): string => {
    if (step.kind === "email")
      return step.templateName === null
        ? t("macros.steps.emailGone")
        : t("macros.steps.email", { template: step.templateName });
    if (step.kind === "field_update") {
      if (!step.field) return t("macros.steps.hiddenField");
      const field = display.getFieldLabel(module, step.field);
      if (step.isValueHidden) return t("macros.steps.hiddenValue", { field });
      return step.value
        ? t("macros.steps.set", { field, value: step.value })
        : t("macros.steps.empty", { field });
    }
    return t("macros.steps.task", { subject: step.subject });
  };
  const details = (step: ShownAction): string => {
    if (step.kind !== "create_task") return "";
    return [
      step.owner === null
        ? t("macros.steps.recordOwner")
        : step.owner && t("macros.steps.owner", { name: step.owner }),
      step.dueInDays !== null && t("macros.steps.due", { count: step.dueInDays }),
      step.priorityValue && choice(step.priority, step.priorityValue),
      step.statusValue && choice(step.status, step.statusValue),
      step.description,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <ol aria-label={t("macros.steps.label")} className="list-decimal space-y-2 pl-6">
      {steps.map((step, index) => {
        const more = details(step);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the actions of a macro never move
          <li key={index}>
            <p>{sentence(step)}</p>
            {more ? <p className="text-sm text-text-muted">{more}</p> : null}
            {step.problem ? (
              <p className="text-sm text-danger">
                {t("macros.steps.problem", { reason: t(`macros.reasons.${step.problem}`) })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
