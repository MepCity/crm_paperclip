import { addDays, startOfZonedDay, zonedDay } from "@crm/core/format";
import type { MessageKey } from "@/i18n/catalogs";

/** The fixed choices of the activity period menu, in the order the reference lists them. */
export const WORKQUEUE_PERIODS = [
  "today-overdue",
  "today",
  "tomorrow",
  "overdue",
  "this-week",
  "next-week",
  "this-month",
  "next-month",
] as const;

export type NamedWorkqueuePeriod = (typeof WORKQUEUE_PERIODS)[number];
export const PERIOD_LABELS = {
  "today-overdue": "modules.workqueue.todayOverdue",
  today: "modules.workqueue.periods.today",
  tomorrow: "modules.workqueue.periods.tomorrow",
  overdue: "modules.workqueue.periods.overdue",
  "this-week": "modules.workqueue.periods.thisWeek",
  "next-week": "modules.workqueue.periods.nextWeek",
  "this-month": "modules.workqueue.periods.thisMonth",
  "next-month": "modules.workqueue.periods.nextMonth",
} as const satisfies Record<NamedWorkqueuePeriod, MessageKey>;
/** A named choice, or one day picked through "On a Specific Date" (`YYYY-MM-DD`). */
export type WorkqueuePeriod = NamedWorkqueuePeriod | { date: string };

/** The home page also lists the coming seven days. */
export type QueuePeriod = WorkqueuePeriod | "next-7-days";

export const DEFAULT_WORKQUEUE_PERIOD: NamedWorkqueuePeriod = "today-overdue";

const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

/** Reads the `period` address parameter; anything unknown is the default. */
export function parseWorkqueuePeriod(value: unknown): WorkqueuePeriod {
  if (typeof value !== "string") return DEFAULT_WORKQUEUE_PERIOD;
  if (WORKQUEUE_PERIODS.includes(value as NamedWorkqueuePeriod))
    return value as NamedWorkqueuePeriod;
  return isDay(value) ? { date: value } : DEFAULT_WORKQUEUE_PERIOD;
}

export function workqueuePeriodParam(period: WorkqueuePeriod): string {
  return typeof period === "string" ? period : period.date;
}

/**
 * Days `[from, before)` of the period in the reader's calendar. `from` is null when every earlier
 * day belongs to it too (the overdue part). Weeks start on Monday, as the reference's calendar.
 */
export function periodDays(
  period: QueuePeriod,
  today: string,
): { from: string | null; before: string } {
  if (typeof period !== "string") return { from: period.date, before: addDays(period.date, 1) };
  const weekday = (new Date(`${today}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  const week = addDays(today, -weekday);
  const month = `${today.slice(0, 7)}-01`;
  const nextMonth = (first: string) => {
    const at = new Date(`${first}T00:00:00.000Z`);
    at.setUTCMonth(at.getUTCMonth() + 1);
    return at.toISOString().slice(0, 10);
  };
  switch (period) {
    case "today-overdue":
      return { from: null, before: addDays(today, 1) };
    case "today":
      return { from: today, before: addDays(today, 1) };
    case "tomorrow":
      return { from: addDays(today, 1), before: addDays(today, 2) };
    case "overdue":
      return { from: null, before: today };
    case "this-week":
      return { from: week, before: addDays(week, 7) };
    case "next-week":
      return { from: addDays(week, 7), before: addDays(week, 14) };
    case "next-7-days":
      return { from: today, before: addDays(today, 7) };
    case "this-month":
      return { from: month, before: nextMonth(month) };
    case "next-month":
      return { from: nextMonth(month), before: nextMonth(nextMonth(month)) };
  }
}

/** The same period as instants: `[from, before)`, with `from` -Infinity for an open start. */
export function periodInstants(
  period: QueuePeriod,
  now: Date,
  timeZone: string,
): { from: number; before: number; today: string } {
  const today = zonedDay(now, timeZone);
  const days = periodDays(period, today);
  return {
    today,
    from: days.from === null ? -Infinity : startOfZonedDay(days.from, timeZone),
    // Overdue time-based activities are late from the moment they start, not from tomorrow.
    before: period === "overdue" ? now.getTime() : startOfZonedDay(days.before, timeZone),
  };
}
