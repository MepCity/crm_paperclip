"use client";

import { formatNumberInput, parseNumberInput } from "@crm/core/format";
import { useState } from "react";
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
  minValue?: number;
  maxValue?: number;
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
  minValue,
  maxValue,
  isInvalid,
  errorMessage,
  ...props
}: DecimalFieldProps) {
  const format = useFormat();
  const t = useUiTranslations();
  const show = (next: DecimalValue) =>
    typeof next === "string" ? next : formatNumberInput(next, format);
  const empty = (next: DecimalValue) =>
    next === null || (typeof next === "number" && Number.isNaN(next));
  const [draft, setDraft] = useState(() => ({ text: show(value), value }));
  const [touched, setTouched] = useState(false);
  let text = draft.text;
  if (!Object.is(draft.value, value) && !(empty(draft.value) && empty(value))) {
    text = show(value);
    setDraft({ text, value });
    setTouched(false);
  }

  function read(next: string): DecimalValue {
    const parsed = parseNumberInput(next, format, { maximumFractionDigits });
    if (parsed.kind === "empty") return null;
    if (parsed.kind === "invalid") return next;
    const outside =
      (minValue !== undefined && parsed.value < minValue) ||
      (maxValue !== undefined && parsed.value > maxValue);
    return outside ? next : parsed.value;
  }

  function step(by: 1 | -1) {
    const start = typeof draft.value === "number" ? draft.value : 0;
    const next = Number((start + by).toFixed(9));
    const kept = Math.min(maxValue ?? next, Math.max(minValue ?? next, next));
    setDraft({ text: show(kept), value: kept });
    setTouched(false);
    onChange(kept);
  }

  const wrong = touched && typeof read(text) === "string";
  return (
    <TextField
      inputMode="decimal"
      {...props}
      value={text}
      isInvalid={Boolean(isInvalid) || wrong}
      errorMessage={
        errorMessage ?? (wrong ? t("records.form.fieldInvalid", { field: props.label }) : undefined)
      }
      onChange={(next) => {
        const entry = read(next);
        setDraft({ text: next, value: entry });
        if (typeof entry !== "string") setTouched(false);
        onChange(entry);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        const by = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : null;
        if (by === null || event.altKey || event.ctrlKey || event.metaKey) return;
        // Unfinished text is left for the person typing it to correct.
        if (props.isReadOnly || props.isDisabled || typeof draft.value === "string") return;
        event.preventDefault();
        step(by);
      }}
      onBlur={(event) => {
        setTouched(true);
        // `2.500` becomes `2500`, so the reader sees which number was understood.
        if (typeof draft.value === "number")
          setDraft({ text: show(draft.value), value: draft.value });
        onBlur?.(event);
      }}
    />
  );
}
