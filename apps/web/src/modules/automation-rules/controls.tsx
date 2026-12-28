"use client";

import { TASK_DUE_DAYS_MAX, TASK_DUE_DAYS_MIN } from "@crm/core/automation/model";
import type { ReactNode } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { DecimalInput } from "@/components/ui/decimal-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { RuleResult } from "./types";

export { controlClass };

/** A visible label above its control. */
export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: every caller nests one control
    <label className="flex flex-col gap-1 text-sm text-text-muted">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel,
}: {
  label: string;
  value: T | "";
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
  hideLabel?: boolean;
}) {
  const select = (
    <select
      aria-label={hideLabel ? label : undefined}
      className={controlClass}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  );
  return hideLabel ? select : <Labeled label={label}>{select}</Labeled>;
}

/**
 * A whole number in the organization's notation; an empty box is `null`. Text that is not such a
 * number stays with its error and is `NaN`, which no rule accepts.
 */
export function WholeNumber({
  label,
  value,
  onChange,
  hideLabel,
  min,
  max,
  errorMessage,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  hideLabel?: boolean;
  min?: number;
  max?: number;
  errorMessage?: string;
}) {
  const input = (
    <DecimalInput
      label={label}
      aria-label={label}
      className={`${controlClass} w-24`}
      maximumFractionDigits={0}
      minValue={min}
      maxValue={max}
      errorMessage={errorMessage}
      value={value}
      onChange={(next) => onChange(typeof next === "string" ? Number.NaN : next)}
    />
  );
  return hideLabel ? input : <Labeled label={label}>{input}</Labeled>;
}

type Translate = ReturnType<typeof useUiTranslations>;

/** `branches.0.scheduled.1.actions.2` as "Condition 1, Scheduled actions 2, Action 3". */
function place(t: Translate, path: string): string {
  const names: string[] = [];
  const parts = path.split(".");
  for (let index = 0; index < parts.length; index++) {
    const count = Number(parts[index + 1]) + 1;
    const part = parts[index];
    if (Number.isNaN(count)) {
      if (part === "name") names.push(t("automation.name"));
      if (part === "trigger") names.push(t("automation.when.title"));
      if (part === "actions") names.push(t("automation.actions"));
      if (part === "criteria") names.push(t("automation.pattern"));
      if (part === "recipients") names.push(t("automation.recipients"));
      if (part === "entries") names.push(t("automation.rule"));
      if (part === "url") names.push(t("automation.url"));
      if (part === "module") names.push(t("automation.module"));
      if (part === "field") names.push(t("automation.field"));
      if (part === "tags") names.push(t("automation.tags"));
      if (part === "subject") names.push(t("automation.subject"));
      if (part === "message") names.push(t("automation.message"));
      if (part === "amount") names.push(t("automation.amount"));
      continue;
    }
    if (part === "branches") names.push(t("automation.condition", { count }));
    if (part === "entries") names.push(t("automation.entry", { count }));
    if (part === "actions") names.push(t("automation.actionNumber", { count }));
    if (part === "scheduled") names.push(t("automation.schedule", { count }));
    if (part === "fields" && names.length === 0)
      names.push(t("automation.when.changedField", { count }));
  }
  return names.join(", ");
}

const PROBLEMS = [
  "required",
  "field",
  "value",
  "criteria",
  "unreachable",
  "deleted_record",
  "before_trigger",
  "assignment_rule",
  "email_template",
  "saved_action",
  "saved_kind",
  "taken",
  "in_use",
  "function",
  "function_admin",
  "function_arguments",
  "circuit",
  "circuit_admin",
] as const;

export function Problem({
  result,
  title,
}: {
  result: RuleResult<unknown> | null;
  /** Stands above the list instead of "the rule". */
  title?: string;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const problems = Object.entries(result.fields ?? {});
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {result.code === "invalid" && problems.length ? (
        <>
          <p className="font-semibold">{title ?? t("automation.problems")}</p>
          <ul className="list-disc pl-5">
            {problems.map(([path, codes]) => {
              const code = codes[0] ?? "invalid";
              const known = PROBLEMS.find((name) => name === code);
              const sentence =
                code === "task_due_days"
                  ? t("automation.taskDueDaysInvalid", {
                      min: TASK_DUE_DAYS_MIN,
                      max: TASK_DUE_DAYS_MAX,
                    })
                  : t(
                      known
                        ? `automation.problem.${known}`
                        : code.startsWith("pattern_")
                          ? "automation.problem.pattern"
                          : "automation.problem.invalid",
                    );
              const where = place(t, path);
              return <li key={path}>{where ? `${where}: ${sentence}` : sentence}</li>;
            })}
          </ul>
        </>
      ) : (
        <p>
          {t(
            result.code === "conflict"
              ? "automation.conflict"
              : result.code === "forbidden"
                ? "automation.forbidden"
                : "automation.error",
          )}
        </p>
      )}
    </div>
  );
}
