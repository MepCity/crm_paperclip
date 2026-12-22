import { parseAlarm, parseRepeat, type Repeat } from "@crm/core/activity-automation/values";
import { type FormatOptions, formatDate, formatDateTime } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";

export type Translate = (key: MessageKey, values?: MessageValues) => string;

export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export function weekdayName(day: string, t: Translate): string {
  const known = WEEKDAYS.find((item) => item === day);
  return known ? t(`records.repeat.days.${known}`) : day;
}

function monthDay(repeat: Repeat, t: Translate): string | null {
  const { monthly } = repeat;
  if (!monthly) return null;
  if (monthly.kind === "day")
    return monthly.day === -1
      ? t("records.repeat.onLastDay")
      : t("records.repeat.onDay", { day: monthly.day });
  const match = /^(-?\d)([A-Z]{2})$/.exec(monthly.value);
  if (!match) return null;
  return t("records.repeat.onNth", {
    nth: t(`records.repeat.nth.${match[1] as "1" | "2" | "3" | "4" | "-1"}`),
    day: weekdayName(match[2] ?? "", t),
  });
}

/** The repeat rule in words, or null for a value that is not one. */
export function repeatText(value: FieldValue, t: Translate, format: FormatOptions): string | null {
  const repeat = parseRepeat(value);
  if (!repeat) return null;
  const { end } = repeat;
  return [
    t(`records.repeat.every.${repeat.frequency}`, { count: repeat.interval }),
    repeat.weekdays.map((day) => weekdayName(day, t)).join(", ") || null,
    monthDay(repeat, t),
    end.kind === "until"
      ? t("records.repeat.untilText", { date: formatDate(end.date, format) })
      : end.kind === "count"
        ? t("records.repeat.countText", { count: end.count })
        : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function alarmText(value: unknown, t: Translate, format: FormatOptions): string | null {
  const alarm = parseAlarm(value);
  if (!alarm) return null;
  const { trigger } = alarm;
  const minutes = trigger.kind === "minutes" ? trigger.minutes : 0;
  const when =
    trigger.kind === "at"
      ? formatDateTime(trigger.instant, format)
      : trigger.kind === "days"
        ? t("records.reminder.daysText", { count: trigger.days, time: trigger.time })
        : minutes === 0
          ? t("records.reminder.atStart")
          : minutes % 1440 === 0
            ? t("records.reminder.daysBefore", { count: minutes / 1440 })
            : minutes % 60 === 0
              ? t("records.reminder.hoursBefore", { count: minutes / 60 })
              : t("records.reminder.minutesBefore", { count: minutes });
  return [
    when,
    alarm.frequency === "NONE" ? null : t(`records.reminder.repeats.${alarm.frequency}`),
    t(`records.reminder.actions.${alarm.action}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What a Reminder or Repeat field says; undefined for every other type of field. */
export function automationFieldText(
  field: Pick<FieldDefinition, "dataType">,
  value: FieldValue,
  t: Translate,
  format: FormatOptions,
): string | null | undefined {
  if (field.dataType === "RRULE") return repeatText(value, t, format);
  if (field.dataType === "ALARM") return alarmText(value, t, format);
  if (field.dataType !== "multireminder") return undefined;
  if (!Array.isArray(value)) return null;
  return value.flatMap((item) => alarmText(item, t, format) ?? []).join("; ") || null;
}
