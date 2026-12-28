"use client";

import {
  type Alarm,
  alarmValue,
  DEFAULT_REMINDER_TIME,
  parseAlarm,
  REMINDER_ACTIONS,
  REMINDER_FREQUENCIES,
} from "@crm/core/activity-automation/values";
import { zonedDay } from "@crm/core/format";
import type { FieldValue } from "@crm/core/records";
import { Checkbox } from "@/components/ui/checkbox";
import { RecordChoice } from "@/components/ui/record-choice";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { dateTimePartsToIso, isoToDateTimeParts } from "@/lib/records/datetime-parts";
import { DateTimeInput } from "./datetime-input";
import { ReminderMailHint } from "./reminder-mail-hint";
import { TimeInput } from "./time-input";

const DAYS_BEFORE = [0, 1, 2, 3, 7, 14];
const QUARTER_MS = 15 * 60_000;

/** A new reminder: by email, on the due day (today without one) at the coming quarter hour. */
function newAlarm(dueDate: string | null | undefined, timeZone: string): Alarm {
  const soon = new Date((Math.floor(Date.now() / QUARTER_MS) + 1) * QUARTER_MS);
  const today = zonedDay(new Date(), timeZone);
  const onDueDay =
    dueDate && dueDate !== today
      ? dateTimePartsToIso(
          { date: dueDate, time: isoToDateTimeParts(soon.toISOString(), timeZone).time },
          timeZone,
        )
      : null;
  return {
    frequency: "NONE",
    action: "EMAIL",
    trigger: { kind: "at", instant: onDueDay ?? soon.toISOString() },
  };
}

export interface ActivityFieldInputProps {
  id?: string;
  label: string;
  hideLabel?: boolean;
  variant?: "activity";
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  disabled?: boolean;
  errorMessage?: string;
  /** Null while the task has no due date; absent when the caller does not know it. */
  dueDate?: string | null;
}

/** Reminder of a task: at a chosen time, or on or before its due date. */
export function ReminderInput({
  id = "reminder",
  label,
  hideLabel,
  variant,
  value,
  onChange,
  disabled,
  errorMessage,
  dueDate,
}: ActivityFieldInputProps) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const on = typeof value === "object" && value !== null;
  const alarm = parseAlarm(value, true) ?? newAlarm(dueDate, timeZone);
  const { trigger } = alarm;
  const fixed = trigger.kind === "at";
  // Without a due date there is nothing to count from or to repeat until.
  const undated = dueDate === null;
  const write = (next: Partial<Alarm>) => onChange(alarmValue({ ...alarm, ...next }));
  const email = alarm.action !== "POPUP";
  const writeDate = (instant: string) =>
    onChange(alarmValue({ ...alarm, trigger: { kind: "at", instant } }));
  const days = trigger.kind === "days" ? trigger.days : 0;
  const time = trigger.kind === "days" ? trigger.time : DEFAULT_REMINDER_TIME;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-reminder-input>
      <Switch
        label={label}
        hideLabel={hideLabel}
        variant={variant}
        aria-label={label}
        isSelected={on}
        isDisabled={disabled}
        onChange={(next) => onChange(next ? alarmValue(newAlarm(dueDate, timeZone)) : null)}
      />
      {on ? (
        <>
          {undated && fixed ? null : (
            <RecordChoice
              id={`${id}-when`}
              label={t("records.reminder.when")}
              value={fixed ? "date" : String(days)}
              disabled={disabled}
              options={[
                ...[...new Set([...DAYS_BEFORE, days])]
                  .sort((a, b) => a - b)
                  .map((count) => ({
                    value: String(count),
                    label: count
                      ? t("records.reminder.daysBeforeDue", { count })
                      : t("records.reminder.onDue"),
                  })),
                { value: "date", label: t("records.reminder.onDate") },
              ]}
              onChange={(next) => {
                if (next === null) return;
                if (next === "date") writeDate("");
                else write({ trigger: { kind: "days", days: Number(next), time } });
              }}
            />
          )}
          {fixed ? (
            <DateTimeInput
              id={`${id}-date`}
              label={t("records.reminder.onDate")}
              value={trigger.kind === "at" ? trigger.instant || null : null}
              disabled={disabled}
              errorMessage={errorMessage}
              // An unfinished date is kept as such: validation asks for it instead of dropping it.
              onChange={(instant) => writeDate(instant ?? "")}
            />
          ) : (
            <TimeInput
              id={`${id}-time`}
              label={t("records.reminder.time")}
              value={time}
              disabled={disabled}
              onChange={(next) => write({ trigger: { kind: "days", days, time: next } })}
              onInvalid={() => write({ trigger: { kind: "days", days, time: "" } })}
              errorMessage={
                time === ""
                  ? t("recordUi.validation.invalidValue", { field: t("records.reminder.time") })
                  : undefined
              }
            />
          )}
          {undated && alarm.frequency === "NONE" ? null : (
            <RecordChoice
              id={`${id}-repeat`}
              label={t("records.reminder.repeat")}
              value={alarm.frequency}
              disabled={disabled}
              options={REMINDER_FREQUENCIES.map((frequency) => ({
                value: frequency,
                label: t(`records.reminder.repeats.${frequency}`),
              }))}
              onChange={(next) => {
                const frequency = REMINDER_FREQUENCIES.find((item) => item === next);
                if (frequency) write({ frequency });
              }}
            />
          )}
          <RecordChoice
            id={`${id}-action`}
            label={t("records.reminder.notify")}
            value={alarm.action}
            disabled={disabled}
            options={REMINDER_ACTIONS.map((action) => ({
              value: action,
              label: t(`records.reminder.actions.${action}`),
            }))}
            onChange={(next) => {
              const action = REMINDER_ACTIONS.find((item) => item === next);
              if (action) write({ action });
            }}
          />
          <Checkbox
            label={t("records.reminder.remindByEmail")}
            isSelected={email}
            isDisabled={disabled}
            onChange={(enabled) => write({ action: enabled ? "EMAILANDPOPUP" : "POPUP" })}
          />
          {email ? <ReminderMailHint task /> : null}
        </>
      ) : null}
    </div>
  );
}
