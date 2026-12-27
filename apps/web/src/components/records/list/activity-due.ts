import { type FormatOptions, textLocale, zonedDay } from "@crm/core/format";
import type { ActivityKind } from "@crm/core/records";

export type ActivityDue = "overdue" | "today" | "upcoming";

/** Short month and numeric day ("Tem 2" / "Jul 2") in the reader's language and time zone. */
export function formatActivityRibbonDate(
  value: string | null | undefined,
  format: FormatOptions,
): string | null {
  if (!value) return null;
  const wholeDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(wholeDay ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat(textLocale(format), {
    month: "short",
    day: "numeric",
    timeZone: wholeDay ? "UTC" : format.timeZone,
  }).formatToParts(date);
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return month && day ? `${month} ${day}` : null;
}

/** Where an open activity stands for a reader in the time zone of `format`. */
export function activityDue(
  { kind, date }: { kind: ActivityKind; date: string | null },
  format: FormatOptions,
  now: Date = new Date(),
): ActivityDue | null {
  if (!date) return null;
  const wholeDay = date.length === 10;
  const day = wholeDay ? date : zonedDay(new Date(date), format.timeZone);
  const today = zonedDay(now, format.timeZone);
  if (day === today) {
    // A meeting that has begun is still going on, a call at an earlier hour was missed.
    const missed = !wholeDay && kind !== "meeting" && new Date(date) < now;
    return missed ? "overdue" : "today";
  }
  return day < today ? "overdue" : "upcoming";
}
