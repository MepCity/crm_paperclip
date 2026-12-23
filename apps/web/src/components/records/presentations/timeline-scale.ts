import { addDays } from "@crm/core/format";

export const TIMELINE_UNITS = ["day", "week", "month", "quarter"] as const;
export type TimelineUnit = (typeof TIMELINE_UNITS)[number];
/** Periods shown at once. */
const SHOWN: Record<TimelineUnit, number> = { day: 14, week: 8, month: 6, quarter: 6 };

export interface TimelinePeriod {
  /** First calendar day of the period. */
  from: string;
  /** First and last visible day, as places on the scale. */
  start: number;
  length: number;
}
export interface TimelineScale {
  /** Visible days in order; without the days off when only working days are shown. */
  days: readonly string[];
  periods: readonly TimelinePeriod[];
}

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** First day of the period `offset` periods after the one of `day`. */
export function periodStart(day: string, unit: TimelineUnit, offset = 0, weekStartsOn = 1): string {
  if (unit === "day") return addDays(day, offset);
  if (unit === "week") return addDays(day, offset * 7 - ((weekday(day) - weekStartsOn + 7) % 7));
  const [year = 0, month = 1] = day.split("-").map(Number);
  const first = unit === "month" ? month - 1 + offset : (Math.ceil(month / 3) - 1 + offset) * 3;
  return new Date(Date.UTC(year, first, 1)).toISOString().slice(0, 10);
}

export const nextWindow = (from: string, unit: TimelineUnit, direction: 1 | -1, weekStartsOn = 1) =>
  periodStart(from, unit, direction * SHOWN[unit], weekStartsOn);

export function timelineScale(
  from: string,
  unit: TimelineUnit,
  isShown: (day: string) => boolean,
  weekStartsOn = 1,
): TimelineScale {
  const days: string[] = [];
  const periods: TimelinePeriod[] = [];
  for (let index = 0; index < SHOWN[unit]; index++) {
    const start = days.length;
    const first = periodStart(from, unit, index, weekStartsOn);
    const next = periodStart(from, unit, index + 1, weekStartsOn);
    for (let day = first; day < next; day = addDays(day, 1)) if (isShown(day)) days.push(day);
    if (days.length > start) periods.push({ from: first, start, length: days.length - start });
  }
  return { days, periods };
}

/** The closest day that is shown; a tie goes to the later one. Gives up after a month of days off. */
export function nearestShownDay(day: string, isShown: (day: string) => boolean): string {
  for (let distance = 0; distance <= 31; distance++) {
    if (isShown(addDays(day, distance))) return addDays(day, distance);
    if (isShown(addDays(day, -distance))) return addDays(day, -distance);
  }
  return day;
}

/** The day `steps` shown days after `day`. */
export function shiftDay(day: string, steps: number, isShown: (day: string) => boolean): string {
  let current = day;
  for (let left = Math.abs(steps); left > 0; ) {
    current = addDays(current, Math.sign(steps));
    if (isShown(current)) left--;
  }
  return current;
}

/**
 * Where a span lies on the scale, cut off at its ends: places from 0 to `days.length`. Null when
 * it is outside; `side` then tells where to look for it.
 */
export function spanOnScale(
  scale: TimelineScale,
  start: string,
  end: string,
): { from: number; to: number; cutStart: boolean; cutEnd: boolean } | { side: "before" | "after" } {
  const first = scale.days[0];
  const last = scale.days.at(-1);
  if (first === undefined || last === undefined || end < first) return { side: "before" };
  if (start > last) return { side: "after" };
  const from = scale.days.findIndex((day) => day >= start);
  const after = scale.days.findIndex((day) => day > end);
  return {
    from,
    to: after === -1 ? scale.days.length : after,
    cutStart: start < first,
    cutEnd: end > last,
  };
}
