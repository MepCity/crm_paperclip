"use client";

import { formatDate } from "@crm/core/format";
import {
  formatTimings,
  MAX_AVAILABLE_DATES,
  MAX_CUSTOM_TIMINGS,
  parseDates,
  parseTimings,
} from "@crm/core/records/booking";
import { useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import type { FormInputProps } from "@/components/records/form/form-model";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { RecordChoice } from "@/components/ui/record-choice";
import { TextCalendarField } from "@/components/ui/text-calendar-field";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useDateMask } from "@/lib/records/use-date-mask";

const PRESETS = [30, 60, 90, 120, 150, 180];
const CUSTOM = "custom";

/** The usual lengths, or any number of minutes. */
export function DurationInput({ onChange, value, ...props }: FormInputProps) {
  const t = useUiTranslations();
  const preset = typeof value === "number" && PRESETS.includes(value);
  const [custom, setCustom] = useState(!preset && value !== null);
  const text = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    if (!hours) return t("commerce.booking.minutes", { count: minutes });
    return minutes % 60
      ? t("commerce.booking.hoursMinutes", { hours, minutes: minutes % 60 })
      : t("commerce.booking.hours", { count: hours });
  };
  return (
    <div className="flex flex-col gap-2">
      <RecordChoice
        id={custom ? undefined : props.id}
        hideLabel
        label={props.field.label}
        value={custom ? CUSTOM : value === null ? null : String(value)}
        options={[
          ...PRESETS.map((minutes) => ({ value: String(minutes), label: text(minutes) })),
          { value: CUSTOM, label: t("commerce.booking.custom") },
        ]}
        disabled={props.disabled}
        required={props.field.required}
        errorMessage={custom ? undefined : props.errorMessage}
        onChange={(next) => {
          setCustom(next === CUSTOM);
          if (next !== CUSTOM) onChange(next === null ? null : Number(next));
        }}
      />
      {custom ? (
        <FieldInput
          {...props}
          hideLabel
          field={{ ...props.field, label: t("commerce.booking.customMinutes") }}
          value={value}
          onChange={onChange}
        />
      ) : null}
    </div>
  );
}

/** Single days, stored as `YYYY-MM-DD` texts and read in the user's own notation. */
export function DatesInput({ id, value, onChange, errorMessage, disabled }: FormInputProps) {
  const t = useUiTranslations();
  const format = useFormat();
  const mask = useDateMask();
  const [typed, setTyped] = useState("");
  const dates = parseDates(value);
  const day = mask.toModel(typed);
  const add = () => {
    if (!day) return;
    onChange(parseDates([...dates, day].join(",")).join(", "));
    setTyped("");
  };
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <TextCalendarField
          id={id}
          label={t("commerce.booking.date")}
          hideLabel
          type="text"
          placeholder={mask.placeholder}
          value={typed}
          isDisabled={disabled}
          isInvalid={Boolean(errorMessage)}
          aria-describedby={errorMessage ? errorId : undefined}
          validationBehavior="aria"
          onChange={setTyped}
        />
        <Button
          variant="secondary"
          size="md"
          isDisabled={disabled || !day || dates.length >= MAX_AVAILABLE_DATES}
          onPress={add}
        >
          {t("commerce.booking.addDate")}
        </Button>
      </div>
      {errorMessage ? (
        <p id={errorId} className="text-sm text-danger">
          {errorMessage}
        </p>
      ) : null}
      {dates.length ? (
        <ul className="flex flex-wrap gap-2">
          {dates.map((date) => {
            const shown = formatDate(date, format);
            return (
              <li
                key={date}
                className="flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-sm"
              >
                {shown}
                <Button
                  variant="ghost"
                  size="compact"
                  isDisabled={disabled}
                  aria-label={t("commerce.booking.removeDate", { date: shown })}
                  onPress={() => onChange(dates.filter((other) => other !== date).join(", "))}
                >
                  <Icons.close aria-hidden className="size-3" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-text-muted">{t("commerce.booking.noDates")}</p>
      )}
    </div>
  );
}

/** Up to three ranges of the day in 24-hour time, as the business hours are entered. */
export function TimingsInput({ id, value, onChange, errorMessage, disabled }: FormInputProps) {
  const t = useUiTranslations();
  // What is typed stays as it is until it makes sense; the service explains what is wrong.
  const rows = typeof value === "string" ? value.split(",").map((row) => row.trim()) : [""];
  const patch = (index: number, side: 0 | 1, next: string) =>
    write(
      rows.map((row, at) => {
        if (at !== index) return row;
        const parts = [row.split("-")[0] ?? "", row.split("-")[1] ?? ""];
        parts[side] = next.replace(/[-,]/g, "").trim();
        return parts.join("-");
      }),
    );
  const write = (next: readonly string[]) => onChange(next.join(", "));
  const tidy = () => {
    const timings = parseTimings(value);
    if (timings?.length === rows.length) onChange(formatTimings(timings));
  };
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a range has no identity but its place
        <div key={index} className="flex items-start gap-2">
          {([0, 1] as const).map((side) => (
            <TextField
              key={side}
              id={index || side ? undefined : id}
              label={t(side ? "commerce.booking.to" : "commerce.booking.from", { n: index + 1 })}
              hideLabel
              placeholder={side ? "17:00" : "09:00"}
              value={row.split("-")[side]?.trim() ?? ""}
              isDisabled={disabled}
              isInvalid={Boolean(errorMessage)}
              aria-describedby={errorMessage ? errorId : undefined}
              onChange={(next) => patch(index, side, next)}
              onBlur={tidy}
            />
          ))}
          {rows.length > 1 ? (
            <Button
              variant="ghost"
              isDisabled={disabled}
              aria-label={t("commerce.booking.removeTiming", { n: index + 1 })}
              onPress={() => write(rows.filter((_, at) => at !== index))}
            >
              <Icons.close aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
      ))}
      {errorMessage ? (
        <p id={errorId} className="text-sm text-danger">
          {errorMessage}
        </p>
      ) : null}
      {rows.length < MAX_CUSTOM_TIMINGS ? (
        <Button
          variant="ghost"
          size="md"
          className="self-start"
          isDisabled={disabled}
          onPress={() => write([...rows, "-"])}
        >
          {t("commerce.booking.addTiming")}
        </Button>
      ) : null}
    </div>
  );
}
