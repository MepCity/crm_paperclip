import { z } from "zod";
import { addDays, isRecordDay, zonedDateTime, zonedDateTimeToInstant } from "../format";

export const ORDINALS = ["first", "second", "third", "fourth", "last"] as const;

const every = (max: number) => z.number().int().min(1).max(max);
/** Sunday 0 … Saturday 6. */
const weekday = z.number().int().min(0).max(6);
const ordinal = z.enum(ORDINALS);

/** How a schedule repeats, counted from its start. */
export const repeatSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once") }),
  z.object({ kind: z.literal("hourly"), every: every(999) }),
  z.object({ kind: z.literal("daily") }),
  z.object({ kind: z.literal("weekly") }),
  z.object({ kind: z.literal("monthly") }),
  z.object({ kind: z.literal("yearly") }),
  z.object({ kind: z.literal("custom_day"), every: every(999), skipWeekend: z.boolean() }),
  z.object({
    kind: z.literal("custom_week"),
    every: every(99),
    days: z.array(weekday).min(1).max(7),
  }),
  z.object({ kind: z.literal("custom_month"), every: every(99), ordinal, weekday }),
  /** In the month of the start. */
  z.object({ kind: z.literal("custom_year"), every: every(20), ordinal, weekday }),
]);
export const endSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("never") }),
  z.object({ kind: z.literal("after"), count: z.number().int().min(1).max(9_999) }),
  /** The day itself still counts. */
  z.object({ kind: z.literal("on"), date: z.string().refine(isRecordDay) }),
]);
export type Repeat = z.infer<typeof repeatSchema>;
export type ScheduleEnd = z.infer<typeof endSchema>;

export interface Rhythm {
  /** Day and time of day on the organization's clock. */
  startDate: string;
  startTime: string;
  repeat: Repeat;
  end: ScheduleEnd;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;
const weekdayOf = (day: string) => new Date(dayNumber(day) * DAY).getUTCDay();
const iso = (year: number, month: number, date: number) =>
  new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
const lastOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The same date in a month that may be too short for it: then its last day. */
const dateIn = (year: number, month: number, date: number) =>
  iso(year, month, Math.min(date, lastOf(year, month)));

function nthWeekday(
  year: number,
  month: number,
  { ordinal: nth, weekday: day }: { ordinal: (typeof ORDINALS)[number]; weekday: number },
): string {
  if (nth === "last") {
    const last = iso(year, month, lastOf(year, month));
    return addDays(last, -((weekdayOf(last) - day + 7) % 7));
  }
  const first = iso(year, month, 1);
  return addDays(first, ((day - weekdayOf(first) + 7) % 7) + 7 * ORDINALS.indexOf(nth));
}

/** The days of the rhythm's period number `index`, and the period a day lies in. */
function periods({ startDate, repeat }: Rhythm): {
  days: (index: number) => string[];
  indexOf: (day: string) => number;
} {
  const [year, month, date] = parts(startDate);
  const inMonth = (step: number, day: (year: number, month: number) => string) => ({
    days: (index: number) => {
      const [y, m] = parts(iso(year, month + index * step, 1));
      return [day(y, m)];
    },
    indexOf: (day: string) => {
      const [y, m] = parts(day);
      return Math.floor(((y - year) * 12 + m - month) / step);
    },
  });
  const inDays = (step: number) => ({
    days: (index: number) => [addDays(startDate, index * step)],
    indexOf: (day: string) => Math.floor((dayNumber(day) - dayNumber(startDate)) / step),
  });
  switch (repeat.kind) {
    case "daily":
      return inDays(1);
    case "weekly":
      return inDays(7);
    case "monthly":
      return inMonth(1, (y, m) => dateIn(y, m, date));
    case "yearly":
      return inMonth(12, (y, m) => dateIn(y, m, date));
    case "custom_day": {
      const { days, indexOf } = inDays(repeat.every);
      return {
        indexOf,
        days: (index) =>
          days(index).filter((day) => !repeat.skipWeekend || ![0, 6].includes(weekdayOf(day))),
      };
    }
    case "custom_week": {
      // Weeks begin on Monday.
      const monday = addDays(startDate, -((weekdayOf(startDate) + 6) % 7));
      return {
        days: (index) =>
          repeat.days
            .map((day) => addDays(monday, index * repeat.every * 7 + ((day + 6) % 7)))
            .sort(),
        indexOf: (day) => Math.floor((dayNumber(day) - dayNumber(monday)) / (7 * repeat.every)),
      };
    }
    case "custom_month":
      return inMonth(repeat.every, (y, m) => nthWeekday(y, m, repeat));
    case "custom_year":
      return inMonth(12 * repeat.every, (y, m) => nthWeekday(y, m, repeat));
    default:
      return { days: () => [], indexOf: () => 0 };
  }
}

/** More than enough periods for any rhythm that has a next time at all. */
const LOOK_AHEAD = 60;

/**
 * The first time of the rhythm after `after`, or null when there is none. Times follow the clock of
 * `timeZone`: a clock change moves the instant, not the time of day. Only `hourly` counts hours.
 * How many runs were made is not known here; "after n times" is the caller's to check.
 */
export function nextOccurrence(rhythm: Rhythm, after: Date, timeZone: string): Date | null {
  const { startDate, startTime, repeat, end } = rhythm;
  const start = zonedDateTimeToInstant(startDate, startTime, timeZone);
  if (!start) return null;
  const before = (at: Date) =>
    end.kind === "on" && zonedDateTime(at, timeZone).date > end.date ? null : at;
  if (repeat.kind === "once") return start > after ? start : null;
  if (repeat.kind === "hourly") {
    const step = repeat.every * HOUR;
    const passed = Math.floor((after.getTime() - start.getTime()) / step) + 1;
    return before(new Date(start.getTime() + Math.max(0, passed) * step));
  }
  const { days, indexOf } = periods(rhythm);
  const from = after > start ? zonedDateTime(after, timeZone).date : startDate;
  const first = Math.max(0, indexOf(from));
  for (let index = first; index < first + LOOK_AHEAD; index++)
    for (const day of days(index)) {
      if (day < startDate) continue;
      const at = zonedDateTimeToInstant(day, startTime, timeZone);
      if (at && at > after) return before(at);
    }
  return null;
}
