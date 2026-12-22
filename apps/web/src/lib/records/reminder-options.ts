import type { FieldValue } from "@crm/core/records";
import { english } from "@/i18n/catalogs";

/** Offsets before the start of a meeting; labels are English, display `records.reminders.<id>`. The background worker delivers what is stored. */
export const REMINDER_OFFSETS = [
  { id: "PT0M", label: english.records.reminders.PT0M },
  { id: "PT5M", label: english.records.reminders.PT5M },
  { id: "PT10M", label: english.records.reminders.PT10M },
  { id: "PT15M", label: english.records.reminders.PT15M },
  { id: "PT30M", label: english.records.reminders.PT30M },
  { id: "PT1H", label: english.records.reminders.PT1H },
  { id: "PT2H", label: english.records.reminders.PT2H },
  { id: "P1D", label: english.records.reminders.P1D },
  { id: "P2D", label: english.records.reminders.P2D },
] as const;

export const REMINDER_CHANNELS = ["EMAIL", "POPUP", "EMAILANDPOPUP"] as const;

/** Preserve channels and offsets from older records, including unfamiliar values. */
function firstAlarm(value: FieldValue | undefined): { index: number; alarm: string } | null {
  if (!Array.isArray(value)) return null;
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const alarm = (entry as Record<string, unknown>).ALARM;
    if (typeof alarm === "string") return { index, alarm };
  }
  return null;
}

export function reminderValue(
  offsetId: string | null,
  channel = "EMAIL",
  previous?: FieldValue,
): FieldValue {
  if (!offsetId) return null;
  const trigger = offsetId === "PT0M" ? offsetId : `-${offsetId}`;
  const existing = firstAlarm(previous);
  if (existing && Array.isArray(previous)) {
    let alarm = existing.alarm;
    for (const [key, next] of [
      ["ACTION", channel],
      ["TRIGGER", trigger],
    ]) {
      const pattern = new RegExp(`(^|;)${key}=[^;]*`);
      alarm = pattern.test(alarm)
        ? alarm.replace(pattern, (_, separator) => `${separator}${key}=${next}`)
        : `${alarm};${key}=${next}`;
    }
    return previous.map((entry, index) =>
      index === existing.index ? { ...(entry as Record<string, FieldValue>), ALARM: alarm } : entry,
    ) as FieldValue;
  }
  return [{ ALARM: `FREQ=NONE;ACTION=${channel};TRIGGER=${trigger}` }];
}

export function reminderOffsetOf(value: FieldValue | undefined): string | null {
  const alarm = firstAlarm(value)?.alarm;
  return alarm?.match(/(?:^|;)TRIGGER=-?([^;]+)(?:;|$)/)?.[1] ?? null;
}

export function reminderChannelOf(value: FieldValue | undefined): string {
  const alarm = firstAlarm(value)?.alarm;
  return alarm?.match(/(?:^|;)ACTION=([^;]+)(?:;|$)/)?.[1] ?? "EMAIL";
}
