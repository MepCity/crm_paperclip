"use client";

import type { MacroReason } from "@crm/core/macros/model";
import type { FieldDefinition } from "@crm/core/records";
import type { ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { MacroCard } from "./macro-page";
import type { ShownAction } from "./port";

type ShownTask = Extract<ShownAction, { kind: "create_task" }>;

/** When a task falls due, counted from the run. */
function useDueText() {
  const t = useUiTranslations();
  return ({ dueInDays, dueUnit }: Pick<ShownTask, "dueInDays" | "dueUnit">) => {
    if (dueInDays === null || Number.isNaN(dueInDays)) return "";
    const count = Math.abs(dueInDays);
    if (dueUnit === "months")
      return t(dueInDays < 0 ? "macros.steps.dueMonthsBefore" : "macros.steps.dueMonths", {
        count,
      });
    return t(dueInDays < 0 ? "macros.steps.dueBefore" : "macros.steps.due", { count });
  };
}
/** An entry of a task's pick list by its label. */
function useTaskChoice() {
  const display = useMetadataDisplayAdapter();
  return (field: FieldDefinition | null, value: string | null) => {
    if (value === null) return null;
    const option = field?.picklist?.find(({ storedValue }) => storedValue === value);
    return field && option
      ? display.getPicklistOptionLabel("Tasks", field.apiName, option, field.globalSet)
      : value;
  };
}

/** The tasks of a macro, on its page and in its form. */
export function TaskTable({
  rows,
}: {
  rows: readonly (Pick<
    ShownTask,
    "subject" | "dueInDays" | "dueUnit" | "priority" | "priorityValue"
  > & { key: string; menu?: ReactNode; problem?: MacroReason | null; details?: string })[];
}) {
  const t = useUiTranslations();
  const dueText = useDueText();
  const choice = useTaskChoice();
  return (
    <table className="w-full text-left">
      <thead>
        <tr className="border-b border-border text-sm text-text-muted">
          <th className="py-2 pr-4 font-semibold">{t("macros.task.subject")}</th>
          <th className="py-2 pr-4 font-semibold">{t("macros.task.dueDate")}</th>
          <th className="py-2 pr-4 font-semibold">{t("macros.task.priority")}</th>
          <th className="w-10" />
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-b border-border align-top last:border-0">
            <td className="py-2 pr-4">
              {row.subject}
              {row.details ? <p className="text-sm text-text-muted">{row.details}</p> : null}
              <StepProblem reason={row.problem ?? null} />
            </td>
            <td className="py-2 pr-4">{dueText(row) || "-"}</td>
            <td className="py-2 pr-4">{choice(row.priority, row.priorityValue) ?? "-"}</td>
            <td className="py-2 text-right">{row.menu}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StepProblem({ reason }: { reason: MacroReason | null }) {
  const t = useUiTranslations();
  return reason ? (
    <p className="text-sm text-danger">
      {t("macros.steps.problem", { reason: t(`macros.reasons.${reason}`) })}
    </p>
  ) : null;
}

/** What a task has besides subject, due date and priority. */
function useTaskDetails() {
  const t = useUiTranslations();
  const choice = useTaskChoice();
  return (step: ShownTask): (string | null)[] => [
    step.owner === null
      ? t("macros.steps.recordOwner")
      : step.owner && t("macros.steps.owner", { name: step.owner }),
    choice(step.status, step.statusValue),
    step.remind
      ? t("macros.steps.remind", {
          when: `${t("records.reminder.daysText", {
            count: step.remind.daysBefore,
            time: step.remind.time,
          })}, ${t(`records.reminder.actions.${step.remind.by}`)}`,
        })
      : null,
    step.description,
  ];
}

/** The actions of a macro on its page, one card per kind. */
export function MacroCards({ module, steps }: { module: string; steps: readonly ShownAction[] }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const detailsOf = useTaskDetails();
  const mail = steps.find((step) => step.kind === "email");
  const updates = steps.filter((step) => step.kind === "field_update");
  const tasks = steps.filter((step) => step.kind === "create_task");
  return (
    <>
      {mail ? (
        <MacroCard title={t("macros.kinds.email")}>
          <p>{mail.templateName ?? t("macros.steps.emailGone")}</p>
          <StepProblem reason={mail.problem} />
        </MacroCard>
      ) : null}
      {updates.length ? (
        <MacroCard title={t("macros.kinds.field_update")}>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-border text-sm text-text-muted">
                <th className="py-2 pr-4 font-semibold">{t("macros.form.field")}</th>
                <th className="py-2 font-semibold">{t("macros.form.newValue")}</th>
              </tr>
            </thead>
            <tbody>
              {updates.map(({ field, value, isValueHidden, problem }, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the actions of a macro never move
                <tr key={index} className="border-b border-border align-top last:border-0">
                  <td className="py-2 pr-4">
                    {field ? display.getFieldLabel(module, field) : t("macros.steps.hiddenField")}
                    <StepProblem reason={problem} />
                  </td>
                  <td className="py-2">{isValueHidden ? "•••" : (value ?? "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </MacroCard>
      ) : null}
      {tasks.length ? (
        <MacroCard title={t("macros.steps.tasks")}>
          <TaskTable
            rows={tasks.map((step, index) => ({
              ...step,
              key: String(index),
              details: detailsOf(step).filter(Boolean).join(" · "),
            }))}
          />
        </MacroCard>
      ) : null}
    </>
  );
}

/** What a macro does, one sentence per action, with what stands in the way of the reader. */
export function MacroSteps({ module, steps }: { module: string; steps: readonly ShownAction[] }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const choice = useTaskChoice();
  const dueText = useDueText();
  const detailsOf = useTaskDetails();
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
    const [owner, ...rest] = detailsOf(step);
    return [owner, dueText(step), choice(step.priority, step.priorityValue), ...rest]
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
            <StepProblem reason={step.problem} />
          </li>
        );
      })}
    </ol>
  );
}
