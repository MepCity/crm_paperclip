"use client";

import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { FieldInput } from "./field-input";

type DurationPart = number | string | null;

/** Splits an `MM:SS` text value; a part that is not a whole number stays text. */
export function parseDuration(value: FieldValue | undefined): {
  minutes: DurationPart;
  seconds: DurationPart;
} {
  const match = typeof value === "string" ? /^([^:]*):(.*)$/.exec(value) : null;
  const read = (text = ""): DurationPart =>
    text === "" ? null : /^\d+$/.test(text) ? Number(text) : text;
  return { minutes: read(match?.[1]), seconds: read(match?.[2]) };
}

/**
 * Joins the two boxes into `MM:SS`; both empty is an empty value. Text that is not a number is kept
 * so that the save is refused instead of storing another duration.
 */
export function formatDuration(minutes: DurationPart, seconds: DurationPart): string | null {
  if (minutes === null && seconds === null) return null;
  const pad = (part: DurationPart) => String(part ?? 0).padStart(2, "0");
  return `${pad(minutes)}:${pad(seconds)}`;
}

function part(field: FieldDefinition, suffix: string, label: string): FieldDefinition {
  return {
    ...field,
    apiName: `${field.apiName}__${suffix}`,
    label,
    dataType: "integer",
    required: false,
  };
}

const durationPart = (value: FieldValue): DurationPart =>
  typeof value === "number" || typeof value === "string" ? value : null;

export interface DurationInputProps {
  field: FieldDefinition;
  id: string;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  errorMessage?: string;
  disabled?: boolean;
}

/** Call duration entry: whole minutes and whole seconds in two boxes, stored as `MM:SS`. */
export function DurationInput({
  field,
  id,
  value,
  onChange,
  errorMessage,
  disabled,
}: DurationInputProps) {
  const t = useUiTranslations();
  const { minutes, seconds } = parseDuration(value);
  return (
    <div className="record-duration-input" data-record-duration>
      <FieldInput
        id={id}
        hideLabel
        field={part(field, "minutes", t("recordUi.form.minutesOf", { label: field.label }))}
        value={minutes}
        numberLimits={{ min: 0 }}
        placeholder={t("recordUi.form.mm")}
        errorMessage={errorMessage}
        disabled={disabled}
        onChange={(next) => onChange(formatDuration(durationPart(next), seconds))}
      />
      <FieldInput
        id={`${id}-seconds`}
        hideLabel
        field={part(field, "seconds", t("recordUi.form.secondsOf", { label: field.label }))}
        value={seconds}
        numberLimits={{ min: 0, max: 59 }}
        placeholder={t("recordUi.form.ss")}
        disabled={disabled}
        onChange={(next) => onChange(formatDuration(minutes, durationPart(next)))}
      />
    </div>
  );
}
