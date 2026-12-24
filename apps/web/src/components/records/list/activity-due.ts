import { type FormatOptions, zonedDay } from "@crm/core/format";
import type { ActivityKind } from "@crm/core/records";

export type ActivityDue = "overdue" | "today" | "upcoming";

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
