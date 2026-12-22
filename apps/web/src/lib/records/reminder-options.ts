import type { FieldValue } from "@crm/core/records";

/** Offsets before the start of a meeting. The background worker delivers what is stored. */
export const REMINDER_OFFSETS = [
  { id: "PT0M", label: "At start" },
  { id: "PT5M", label: "5 minutes before" },
  { id: "PT10M", label: "10 minutes before" },
  { id: "PT15M", label: "15 minutes before" },
  { id: "PT30M", label: "30 minutes before" },
  { id: "PT1H", label: "1 hour before" },
  { id: "PT2H", label: "2 hours before" },
  { id: "P1D", label: "1 day before" },
  { id: "P2D", label: "2 days before" },
] as const;

export const REMINDER_CHANNELS = ["EMAIL", "POPUP", "EMAILANDPOPUP"] as const;

/** The stored alarms and where each stands; other entries of older records are left alone. */
function alarms(value: FieldValue | undefined): { index: number; alarm: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
    const alarm = (entry as Record<string, unknown>).ALARM;
    return typeof alarm === "string" ? [{ index, alarm }] : [];
  });
}

export const reminderCount = (value: FieldValue | undefined): number => alarms(value).length;

/**
 * `previous` with its reminder number `position` set, added or (without an offset) taken out.
 * Channels, offsets and other parameters of older records stay as they are.
 */
export function reminderValue(
  offsetId: string | null,
  channel = "EMAIL",
  previous?: FieldValue,
  position = 0,
): FieldValue {
  const entries = Array.isArray(previous) ? (previous as FieldValue[]) : [];
  const existing = alarms(previous)[position];
  if (!offsetId) {
    const rest = entries.filter((_, index) => index !== existing?.index) as FieldValue;
    return reminderCount(rest) > 0 ? rest : null;
  }
  const trigger = offsetId === "PT0M" ? offsetId : `-${offsetId}`;
  if (existing) {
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
    return entries.map((entry, index) =>
      index === existing.index ? { ...(entry as Record<string, FieldValue>), ALARM: alarm } : entry,
    ) as FieldValue;
  }
  const added = { ALARM: `FREQ=NONE;ACTION=${channel};TRIGGER=${trigger}` };
  return (reminderCount(previous) > 0 ? [...entries, added] : [added]) as FieldValue;
}

export function reminderOffsetOf(value: FieldValue | undefined, position = 0): string | null {
  const alarm = alarms(value)[position]?.alarm;
  return alarm?.match(/(?:^|;)TRIGGER=-?([^;]+)(?:;|$)/)?.[1] ?? null;
}

export function reminderChannelOf(value: FieldValue | undefined, position = 0): string {
  const alarm = alarms(value)[position]?.alarm;
  return alarm?.match(/(?:^|;)ACTION=([^;]+)(?:;|$)/)?.[1] ?? "EMAIL";
}
