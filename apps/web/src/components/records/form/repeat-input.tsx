"use client";

import {
  editRepeatValue,
  parseRepeat,
  REPEAT_FREQUENCIES,
  REPEAT_NUMBER_LIMITS,
  type Repeat,
  repeatNumber,
  repeatValue,
} from "@crm/core/activity-automation/values";
import { zonedDay } from "@crm/core/format";
import { useState } from "react";
import { RecordChoice } from "@/components/ui/record-choice";
import { Switch } from "@/components/ui/switch";
import { TextCalendarField } from "@/components/ui/text-calendar-field";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { WEEKDAYS, weekdayName } from "@/lib/records/automation-text";
import { isCalendarDate } from "@/lib/records/calendar-date";
import { useDateMask } from "@/lib/records/use-date-mask";
import type { ActivityFieldInputProps } from "./reminder-input";

const DEFAULT_REPEAT: Repeat = {
  frequency: "DAILY",
  interval: 1,
  weekdays: [],
  monthly: null,
  end: { kind: "never" },
};
const NTH = ["1", "2", "3", "4", "-1"] as const;

/** An invalid draft stays visible and makes the form's repeat rule unsavable. */
function CountInput({
  id,
  label,
  value,
  max,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = Number.isNaN(value);
  return (
    <TextField
      id={id}
      label={label}
      inputMode="numeric"
      value={draft ?? (Number.isNaN(value) ? "" : String(value))}
      isDisabled={disabled}
      isInvalid={invalid}
      errorMessage={invalid ? t("records.repeat.wholeNumber", { max }) : undefined}
      onChange={(next) => {
        setDraft(next);
        onChange(repeatNumber(next, max) ?? Number.NaN);
      }}
      onBlur={() => {
        if (!invalid) setDraft(null);
      }}
    />
  );
}

/** Repeat of a task or a meeting. The rule starts at the activity's own date. */
export function RepeatInput({
  id = "repeat",
  label,
  hideLabel,
  variant,
  value,
  onChange,
  disabled,
  errorMessage,
}: ActivityFieldInputProps) {
  const t = useUiTranslations();
  const on = typeof value === "object" && value !== null;
  const draft = parseRepeat(value, true);
  const repeat = draft ?? DEFAULT_REPEAT;
  const { end, monthly } = repeat;
  const { timeZone } = useFormat();
  const mask = useDateMask();
  const [untilDraft, setUntilDraft] = useState<string | null>(null);
  const write = (next: Partial<Repeat>) =>
    onChange(draft ? editRepeatValue(value, draft, next) : repeatValue({ ...repeat, ...next }));
  const invalidNumber = [
    repeat.interval,
    end.kind === "count" ? end.count : undefined,
    monthly?.kind === "day" ? monthly.day : undefined,
  ].some(Number.isNaN);
  const monthlyKind =
    monthly?.kind === "weekday"
      ? "weekday"
      : monthly?.kind === "day"
        ? monthly.day === -1
          ? "last"
          : "day"
        : "same";
  const nth = monthly?.kind === "weekday" ? monthly.value.slice(0, -2) : "1";
  const nthDay = monthly?.kind === "weekday" ? monthly.value.slice(-2) : "MO";
  const weekdayOptions = WEEKDAYS.map((day) => ({ value: day, label: weekdayName(day, t) }));
  return (
    <div className="flex min-w-0 flex-col gap-2" data-repeat-input>
      <Switch
        label={label}
        hideLabel={hideLabel}
        variant={variant}
        aria-label={label}
        isSelected={on}
        isDisabled={disabled}
        onChange={(next) => onChange(next ? repeatValue(DEFAULT_REPEAT) : null)}
      />
      {on ? (
        <>
          <RecordChoice
            id={`${id}-frequency`}
            label={t("records.repeat.frequency")}
            value={repeat.frequency}
            disabled={disabled}
            options={REPEAT_FREQUENCIES.map((item) => ({
              value: item,
              label: t(`records.repeat.frequencies.${item}`),
            }))}
            onChange={(next) => {
              const frequency = REPEAT_FREQUENCIES.find((item) => item === next);
              if (frequency && frequency !== repeat.frequency)
                write({ frequency, weekdays: [], monthly: null });
            }}
          />
          <CountInput
            id={`${id}-interval`}
            label={t(`records.repeat.interval.${repeat.frequency}`)}
            value={repeat.interval}
            max={REPEAT_NUMBER_LIMITS.INTERVAL}
            disabled={disabled}
            onChange={(interval) => write({ interval })}
          />
          {repeat.frequency === "WEEKLY" ? (
            <fieldset className="flex flex-wrap gap-1" disabled={disabled}>
              <legend className="mb-1 text-sm">{t("records.repeat.onDays")}</legend>
              {WEEKDAYS.map((day) => {
                const selected = repeat.weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={selected}
                    className={`rounded-md border px-2 py-1 text-sm ${selected ? "border-primary bg-primary text-primary-text" : "border-border"}`}
                    onClick={() =>
                      write({
                        weekdays: WEEKDAYS.filter((item) =>
                          item === day ? !selected : repeat.weekdays.includes(item),
                        ),
                      })
                    }
                  >
                    {weekdayName(day, t)}
                  </button>
                );
              })}
            </fieldset>
          ) : null}
          {repeat.frequency === "MONTHLY" ? (
            <>
              <RecordChoice
                id={`${id}-monthly`}
                label={t("records.repeat.onDays")}
                value={monthlyKind}
                disabled={disabled}
                options={(["same", "day", "last", "weekday"] as const).map((item) => ({
                  value: item,
                  label: t(`records.repeat.monthly.${item}`),
                }))}
                onChange={(next) =>
                  write({
                    monthly:
                      next === "day"
                        ? { kind: "day", day: 1 }
                        : next === "last"
                          ? { kind: "day", day: -1 }
                          : next === "weekday"
                            ? { kind: "weekday", value: "1MO" }
                            : null,
                  })
                }
              />
              {monthly?.kind === "day" && monthly.day !== -1 ? (
                <CountInput
                  id={`${id}-day`}
                  label={t("records.repeat.monthly.day")}
                  value={monthly.day}
                  max={REPEAT_NUMBER_LIMITS.BYMONTHDAY}
                  disabled={disabled}
                  onChange={(day) => write({ monthly: { kind: "day", day } })}
                />
              ) : null}
              {monthly?.kind === "weekday" ? (
                <>
                  <RecordChoice
                    id={`${id}-nth`}
                    label={t("records.repeat.nthLabel")}
                    value={nth}
                    disabled={disabled}
                    options={NTH.map((item) => ({
                      value: item,
                      label: t(`records.repeat.nth.${item}`),
                    }))}
                    onChange={(next) =>
                      next && write({ monthly: { kind: "weekday", value: `${next}${nthDay}` } })
                    }
                  />
                  <RecordChoice
                    id={`${id}-nth-day`}
                    label={t("records.repeat.weekday")}
                    value={nthDay}
                    disabled={disabled}
                    options={weekdayOptions}
                    onChange={(next) =>
                      next && write({ monthly: { kind: "weekday", value: `${nth}${next}` } })
                    }
                  />
                </>
              ) : null}
            </>
          ) : null}
          <RecordChoice
            id={`${id}-end`}
            label={t("records.repeat.ends")}
            value={end.kind}
            disabled={disabled}
            options={(["never", "count", "until"] as const).map((item) => ({
              value: item,
              label: t(`records.repeat.end.${item}`),
            }))}
            onChange={(next) => {
              setUntilDraft(null);
              if (next === "until") {
                // Always a complete date, so that the rule never means something else than it shows.
                const date = new Date(`${zonedDay(new Date(), timeZone)}T00:00:00Z`);
                date.setUTCMonth(date.getUTCMonth() + 1);
                write({ end: { kind: "until", date: date.toISOString().slice(0, 10) } });
              }
              if (next === "count") write({ end: { kind: "count", count: 10 } });
              if (next === "never") write({ end: { kind: "never" } });
            }}
          />
          {end.kind === "count" ? (
            <CountInput
              id={`${id}-count`}
              label={t("records.repeat.countLabel")}
              value={end.count}
              max={REPEAT_NUMBER_LIMITS.COUNT}
              disabled={disabled}
              onChange={(count) => write({ end: { kind: "count", count } })}
            />
          ) : null}
          {end.kind === "until" ? (
            <TextCalendarField
              id={`${id}-until`}
              label={t("records.repeat.untilLabel")}
              type="text"
              name={`${id}-until`}
              placeholder={mask.placeholder}
              value={untilDraft ?? mask.toDisplay(end.date)}
              onBlur={() => setUntilDraft(null)}
              isDisabled={disabled}
              validationBehavior="aria"
              onChange={(next) => {
                setUntilDraft(next);
                const date = mask.toModel(next);
                if (date && isCalendarDate(date)) {
                  write({ end: { kind: "until", date } });
                  setUntilDraft(null);
                }
              }}
            />
          ) : null}
        </>
      ) : null}
      {errorMessage && !invalidNumber ? (
        <p className="record-form-validation-error">{errorMessage}</p>
      ) : null}
    </div>
  );
}
