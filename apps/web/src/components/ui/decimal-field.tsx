"use client";

import { formatNumberInput, parseNumberInput } from "@crm/core/format";
import { type ComponentProps, useId, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { TextField, type TextFieldProps } from "./text-field";

/**
 * What a number input holds: a number, nothing, or the typed text itself while it is not a number
 * the field accepts. Text never saves; form validation reports it.
 */
export type DecimalValue = number | string | null;

export interface DecimalFieldProps
  extends Omit<TextFieldProps, "value" | "defaultValue" | "onChange" | "type" | "errorMessage"> {
  value: DecimalValue;
  onChange: (value: DecimalValue) => void;
  errorMessage?: string;
  /** Most decimals the field keeps; more than that is an error, never a silent rounding. */
  maximumFractionDigits?: number;
  maximumDigits?: number | undefined;
  minValue?: number;
  maxValue?: number;
}

interface DecimalEntryOptions {
  maximumDigits?: number | undefined;
  value: DecimalValue;
  onChange: (value: DecimalValue) => void;
  maximumFractionDigits?: number;
  minValue?: number;
  maxValue?: number;
}

/** The typed text of a number input and the value it stands for in the organization's notation. */
function useDecimalEntry({
  value,
  onChange,
  maximumFractionDigits,
  maximumDigits,
  minValue,
  maxValue,
}: DecimalEntryOptions) {
  const format = useFormat();
  const show = (next: DecimalValue) =>
    typeof next === "string" ? next : formatNumberInput(next, format);
  const empty = (next: DecimalValue) =>
    next === null || (typeof next === "number" && Number.isNaN(next));
  const [draft, setDraft] = useState(() => ({ text: show(value), value }));
  const [touched, setTouched] = useState(false);
  let text = draft.text;
  // A model that can only hold numbers keeps NaN while the typed text is not one.
  const echo = typeof draft.value === "string" && Number.isNaN(value);
  if (!echo && !Object.is(draft.value, value) && !(empty(draft.value) && empty(value))) {
    text = show(value);
    setDraft({ text, value });
    setTouched(false);
  }

  function read(next: string) {
    const parsed = parseNumberInput(next, format, { maximumFractionDigits, maximumDigits });
    if (parsed.kind === "empty") return { value: null };
    if (parsed.kind === "invalid") return { value: next, reason: parsed.reason };
    const outside =
      (minValue !== undefined && parsed.value < minValue) ||
      (maxValue !== undefined && parsed.value > maxValue);
    return outside ? { value: next, reason: "range" } : { value: parsed.value };
  }

  function step(by: 1 | -1) {
    const start = typeof draft.value === "number" ? draft.value : 0;
    const next = Number((start + by).toFixed(9));
    const kept = Math.min(maxValue ?? next, Math.max(minValue ?? next, next));
    setDraft({ text: show(kept), value: kept });
    setTouched(false);
    onChange(kept);
  }

  const problem = touched && typeof draft.value === "string" ? read(text).reason : undefined;
  return {
    text,
    value: draft.value,
    touched,
    wrong: problem !== undefined,
    tooLarge: problem === "tooLarge",
    step,
    type(next: string) {
      const { value: entry } = read(next);
      setDraft({ text: next, value: entry });
      if (typeof entry !== "string") setTouched(false);
      onChange(entry);
    },
    leave() {
      setTouched(true);
      // `2.500` becomes `2500`, so the reader sees which number was understood.
      if (typeof draft.value === "number")
        setDraft({ text: show(draft.value), value: draft.value });
    },
  };
}

/**
 * Number entry in the organization's notation. Nothing typed or pasted is ever dropped or changed
 * into another number: text that is not a number stays visible with an error.
 */
export function DecimalField({
  value,
  onChange,
  onBlur,
  onKeyDown,
  maximumFractionDigits,
  maximumDigits,
  minValue,
  maxValue,
  isInvalid,
  errorMessage,
  ...props
}: DecimalFieldProps) {
  const t = useUiTranslations();
  const entry = useDecimalEntry({
    value,
    onChange,
    maximumFractionDigits,
    maximumDigits,
    minValue,
    maxValue,
  });
  return (
    <TextField
      inputMode="decimal"
      {...props}
      value={entry.text}
      isInvalid={Boolean(isInvalid) || entry.wrong}
      errorMessage={
        errorMessage ??
        (entry.tooLarge
          ? t("serverErrors.messages.numberTooLarge")
          : entry.wrong
            ? t("records.form.fieldInvalid", { field: props.label })
            : undefined)
      }
      onChange={entry.type}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        const by = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : null;
        if (by === null || event.altKey || event.ctrlKey || event.metaKey) return;
        // Unfinished text is left for the person typing it to correct.
        if (props.isReadOnly || props.isDisabled || typeof entry.value === "string") return;
        event.preventDefault();
        entry.step(by);
      }}
      onBlur={(event) => {
        entry.leave();
        onBlur?.(event);
      }}
    />
  );
}

export interface DecimalInputProps
  extends DecimalEntryOptions,
    Omit<ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "type" | "min" | "max"> {
  /** Names the field in the error text. */
  label: string;
  errorMessage?: string;
}

/** The same entry as a bare input, for editors that lay out their own label. */
export function DecimalInput({
  value,
  onChange,
  maximumFractionDigits,
  maximumDigits,
  minValue,
  maxValue,
  label,
  required,
  errorMessage,
  ...props
}: DecimalInputProps) {
  const t = useUiTranslations();
  const errorId = useId();
  const entry = useDecimalEntry({
    value,
    onChange,
    maximumFractionDigits,
    maximumDigits,
    minValue,
    maxValue,
  });
  const wrong =
    Boolean(errorMessage) ||
    entry.wrong ||
    (Boolean(required) && entry.touched && entry.text.trim() === "");
  return (
    <>
      <input
        {...props}
        type="text"
        inputMode="decimal"
        value={entry.text}
        aria-required={required || undefined}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? errorId : undefined}
        onChange={(event) => entry.type(event.target.value)}
        onBlur={entry.leave}
      />
      {wrong && (
        <span id={errorId} role="alert" className="text-xs text-danger">
          {errorMessage ??
            (entry.tooLarge
              ? t("serverErrors.messages.numberTooLarge")
              : t("records.form.fieldInvalid", { field: label }))}
        </span>
      )}
    </>
  );
}
