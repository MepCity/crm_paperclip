import type { ThresholdSpan } from "../records/thresholds";
import type { OffsetUnit, RuleTrigger } from "./model";

const MINUTE = 60_000;
const DAY = 86_400_000;
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

interface LocalTime {
  year: number;
  month: number;
  day: number;
  minutes: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(instant: number, timeZone: string): number {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, format);
  }
  const part = Object.fromEntries(
    format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  ) as Record<string, number>;
  return Date.UTC(
    part.year as number,
    (part.month as number) - 1,
    part.day,
    part.hour,
    part.minute,
    part.second,
  );
}

function local(instant: number, timeZone: string): LocalTime {
  const wall = new Date(wallClock(instant, timeZone));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth(),
    day: wall.getUTCDate(),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
  };
}

/** The instant a wall clock in `timeZone` shows this local time. */
function instantOf({ year, month, day, minutes }: LocalTime, timeZone: string): number {
  const wanted = Date.UTC(year, month, day) + minutes * MINUTE;
  let guess = wanted;
  // Twice, because the offset at the first guess may be the one across a clock change.
  for (let pass = 0; pass < 2; pass++) guess = wanted - (wallClock(guess, timeZone) - guess);
  return guess;
}

function addMonths(time: LocalTime, months: number): LocalTime {
  const first = new Date(Date.UTC(time.year, time.month + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return {
    ...time,
    year: first.getUTCFullYear(),
    month: first.getUTCMonth(),
    day: Math.min(time.day, last),
  };
}

/** The days an organization works: weekdays Sunday 0 … Saturday 6, without its holidays. */
export interface WorkDays {
  days: readonly number[];
  /** `YYYY-MM-DD` days nobody works. */
  holidays: ReadonlySet<string>;
  /** `HH:mm` of a working day, 09:00 to 17:00 until the organization sets them. */
  start?: string;
  end?: string;
}
export const DEFAULT_WORK_DAYS: WorkDays = { days: [1, 2, 3, 4, 5], holidays: new Set() };

/** Walks `amount` working days from a day; the days in between that are off do not count. */
function addWorkDays(day: number, amount: number, { days, holidays }: WorkDays): number {
  if (!days.length) return day + amount * DAY;
  const step = amount < 0 ? -DAY : DAY;
  let at = day;
  for (let left = Math.abs(amount); left > 0; ) {
    at += step;
    const date = new Date(at);
    if (days.includes(date.getUTCDay()) && !holidays.has(date.toISOString().slice(0, 10))) left--;
  }
  return at;
}

/** Moves an instant; days, weeks and months keep the local time of day. */
export function shift(
  instant: number,
  amount: number,
  unit: OffsetUnit,
  timeZone: string,
  workDays: WorkDays = DEFAULT_WORK_DAYS,
): number {
  if (unit === "minutes") return instant + amount * MINUTE;
  if (unit === "hours") return instant + amount * 60 * MINUTE;
  const at = local(instant, timeZone);
  if (unit === "months") return instantOf(addMonths(at, amount), timeZone);
  const day = Date.UTC(at.year, at.month, at.day);
  const moved = new Date(
    unit === "business_days"
      ? addWorkDays(day, amount, workDays)
      : day + amount * (unit === "weeks" ? 7 : 1) * DAY,
  );
  return instantOf(
    {
      year: moved.getUTCFullYear(),
      month: moved.getUTCMonth(),
      day: moved.getUTCDate(),
      minutes: at.minutes,
    },
    timeZone,
  );
}

const minutesOf = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

/** When a span of an assignment threshold that began at `instant` is over. */
export function spanEnd(
  instant: number,
  { amount, unit }: ThresholdSpan,
  timeZone: string,
  workDays: WorkDays = DEFAULT_WORK_DAYS,
): number {
  if (unit !== "business_hours") return shift(instant, amount, unit, timeZone, workDays);
  const opens = minutesOf(workDays.start ?? "09:00");
  const closes = minutesOf(workDays.end ?? "17:00");
  if (!workDays.days.length || closes <= opens) return instant + amount * 60 * MINUTE;
  let left = amount * 60 * MINUTE;
  const from = local(instant, timeZone);
  let day = Date.UTC(from.year, from.month, from.day);
  // A year of holidays in a row would still end here.
  for (let walked = 0; walked < 5_000; walked++, day += DAY) {
    const date = new Date(day);
    if (
      !workDays.days.includes(date.getUTCDay()) ||
      workDays.holidays.has(date.toISOString().slice(0, 10))
    )
      continue;
    const at = { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() };
    const start = Math.max(instant, instantOf({ ...at, minutes: opens }, timeZone));
    const end = instantOf({ ...at, minutes: closes }, timeZone);
    if (end <= start) continue;
    if (start + left <= end) return start + left;
    left -= end - start;
  }
  return instant + amount * 60 * MINUTE;
}

/** The instant a stored date or date-time means; a day starts at local midnight. */
export function fieldInstant(
  value: unknown,
  timeZone: string,
  time?: string | null,
): number | null {
  if (typeof value !== "string" || value === "") return null;
  const dayOnly = DAY_ONLY.test(value);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  if (!dayOnly && !time) return parsed;
  const [hour = 0, minute = 0] = (time ?? "00:00").split(":").map(Number);
  const day = dayOnly
    ? {
        year: Number(value.slice(0, 4)),
        month: Number(value.slice(5, 7)) - 1,
        day: Number(value.slice(8, 10)),
      }
    : local(parsed, timeZone);
  return instantOf({ ...day, minutes: hour * 60 + minute }, timeZone);
}

/** When a date rule runs next for this field value, at or after `from`; null when it is over. */
export function nextDateRun(
  trigger: Extract<RuleTrigger, { kind: "date" }>,
  value: unknown,
  from: number,
  timeZone: string,
  workDays?: WorkDays,
): number | null {
  const base = fieldInstant(value, timeZone, trigger.time);
  if (base === null) return null;
  const sign = trigger.direction === "before" ? -1 : trigger.direction === "after" ? 1 : 0;
  const due = (months: number) =>
    shift(
      months ? shift(base, months, "months", timeZone) : base,
      sign * trigger.amount,
      trigger.unit,
      timeZone,
      workDays,
    );
  const first = due(0);
  if (first >= from) return first;
  if (trigger.recurrence === "once") return null;
  const step = trigger.recurrence === "monthly" ? 1 : 12;
  // Start just before the target so long-past dates need no long walk.
  let count = Math.max(1, Math.floor((from - first) / (31 * step * DAY)));
  while (due(count * step) < from) count++;
  return due(count * step);
}
