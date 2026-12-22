"use client";

import {
  type Alarm,
  alarmValue,
  DEFAULT_REMINDER_TIME,
  isUnfinishedAlarm,
  parseAlarm,
  REMINDER_ACTIONS,
  REMINDER_FREQUENCIES,
} from "@crm/core/activity-automation/values";
import type { FieldValue } from "@crm/core/records";
import { RecordChoice } from "@/components/ui/record-choice";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { DateTimeInput } from "./datetime-input";
import { TimeInput } from "./time-input";

const DAYS_BEFORE = [0, 1, 2, 3, 7, 14];
const DEFAULT_ALARM: Alarm = {
  frequency: "NONE",
  action: "POPUP",
  trigger: { kind: "days", days: 0, time: DEFAULT_REMINDER_TIME },
};

export interface ActivityFieldInputProps {
  id?: string;
  label: string;
  hideLabel?: boolean;
  variant?: "activity";
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  disabled?: boolean;
  errorMessage?: string;
}

/** Reminder of a task: on or before its due date, or at a chosen time. */
export function ReminderInput({
  id = "reminder",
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
  const alarm = parseAlarm(value) ?? DEFAULT_ALARM;
  const { trigger } = alarm;
  const fixed = trigger.kind === "at" || isUnfinishedAlarm(value);
  const write = (next: Partial<Alarm>) => onChange(alarmValue({ ...alarm, ...next }));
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
        onChange={(next) => onChange(next ? alarmValue(DEFAULT_ALARM) : null)}
      />
      {on ? (
        <>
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
          {fixed ? (
            <DateTimeInput
              id={`${id}-date`}
              label={t("records.reminder.onDate")}
              value={trigger.kind === "at" ? trigger.instant : null}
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
            />
          )}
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
        </>
      ) : null}
    </div>
  );
}
