import { startOfZonedDay, zonedDateTime, zonedDateTimeToInstant } from "@crm/core/format";

/** Date-time form values travel as UTC ISO text; the form edits a day and a time of day in `timeZone`. */
export interface DateTimeParts {
  date: string;
  time: string;
}

/** A day-only (All day) value is read in UTC so the stored day never shifts with the time zone. */
export function isoToDateTimeParts(
  iso: string | null | undefined,
  timeZone: string,
  dateOnly = false,
): DateTimeParts {
  if (!iso) return { date: "", time: "" };
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return { date: "", time: "" };
  if (dateOnly) return { date: parsed.toISOString().slice(0, 10), time: "" };
  return zonedDateTime(parsed, timeZone);
}

/** Null while the entry is incomplete or not a real day / time. */
export function dateTimePartsToIso(
  parts: DateTimeParts,
  timeZone: string,
  dateOnly = false,
): string | null {
  const instant = dateOnly
    ? startOfZonedDay(parts.date, "UTC")
    : zonedDateTimeToInstant(parts.date, parts.time, timeZone)?.getTime();
  return instant !== undefined && Number.isFinite(instant) ? new Date(instant).toISOString() : null;
}

/** The next time the clock in `timeZone` shows a whole hour. */
export function nextFullHour(timeZone: string, now: Date = new Date()): Date {
  const minute = Number(zonedDateTime(now, timeZone).time.slice(3));
  const started = Math.floor(now.getTime() / 60_000) * 60_000;
  return new Date(started + (60 - minute) * 60_000);
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 3_600_000);
}

/**
 * Provisional rule when All day is cleared: From keeps its day at the next whole hour after
 * `now`, To is one hour later — the same calculation as a new Meeting Information window.
 */
export function allDayClearedTime(index: 0 | 1, timeZone: string, now: Date = new Date()): string {
  const start = nextFullHour(timeZone, now);
  return zonedDateTime(index === 0 ? start : addHours(start, 1), timeZone).time;
}
