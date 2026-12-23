/**
 * Wall-clock arithmetic in a named time zone, on top of `Intl` alone. A calendar day is
 * `YYYY-MM-DD` and a time of day `HH:mm`; instants are epoch milliseconds or `Date`s.
 */

/** The zone of the reference organization, used for every new organization. */
export const DEFAULT_ORGANIZATION_TIME_ZONE = "Europe/Istanbul";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || !/^[A-Za-z]/.test(timeZone)) return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

const OFFSET_BLOCK_MS = 6 * 3_600_000;
const OFFSET_BLOCKS = 20_000;
/** Years in which every clock reading is a plain Gregorian one. */
const OFFSETS_FROM = Date.UTC(1900, 0, 1);
const OFFSETS_UNTIL = Date.UTC(2200, 0, 1);
/** By zone: milliseconds ahead of UTC in a block of six hours; null when the clock changes in it. */
const blockOffsets = new Map<string, Map<number, number | null>>();

function blockOffset(block: number, timeZone: string): number | null {
  let known = blockOffsets.get(timeZone);
  if (!known) {
    known = new Map();
    blockOffsets.set(timeZone, known);
  }
  let offset = known.get(block);
  if (offset === undefined) {
    const start = block * OFFSET_BLOCK_MS;
    const end = start + OFFSET_BLOCK_MS - 1;
    const first = readWallClock(start, timeZone) - start;
    offset = readWallClock(end, timeZone) - end === first ? first : null;
    if (known.size >= OFFSET_BLOCKS) known.clear();
    known.set(block, offset);
  }
  return offset;
}

/**
 * The clock reading in `timeZone` at `instant`, encoded as if it were a UTC timestamp. Lists read
 * it for every date of every record and `Intl` is slow, so the offset is asked once per six hours.
 */
export function wallClockAsUtc(instant: number, timeZone: string): number {
  if (instant >= OFFSETS_FROM && instant < OFFSETS_UNTIL) {
    const offset = blockOffset(Math.floor(instant / OFFSET_BLOCK_MS), timeZone);
    if (offset !== null) return instant + offset;
  }
  return readWallClock(instant, timeZone);
}

function readWallClock(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant))
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  const wall = new Date(0);
  wall.setUTCFullYear(parts.year ?? 0, (parts.month ?? 1) - 1, parts.day ?? 1);
  wall.setUTCHours(parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0);
  return wall.getTime() + (((instant % 1000) + 1000) % 1000);
}

/** Minutes `timeZone` is ahead of UTC at `instant`. */
export function zoneOffsetMinutes(instant: number | Date, timeZone: string): number {
  const at = typeof instant === "number" ? instant : instant.getTime();
  return Math.round((wallClockAsUtc(at, timeZone) - at) / 60_000);
}

/**
 * The instant a clock reading (encoded as if it were UTC) stands for. A reading that happens twice (clocks go back) is the
 * first one; one that is skipped (clocks go forward) moves on by the length of the gap.
 */
export function wallClockToInstant(wall: number, timeZone: string): number {
  const before = zoneOffsetMinutes(wall - 86_400_000, timeZone) * 60_000;
  const after = zoneOffsetMinutes(wall + 86_400_000, timeZone) * 60_000;
  const matches = [wall - before, wall - after].filter(
    (at) => wallClockAsUtc(at, timeZone) === wall,
  );
  return matches.length ? Math.min(...matches) : wall - before;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** The day and time of day `instant` falls on in `timeZone`. */
export function zonedDateTime(
  instant: number | Date,
  timeZone: string,
): { date: string; time: string } {
  const at = typeof instant === "number" ? instant : instant.getTime();
  const iso = new Date(wallClockAsUtc(at, timeZone)).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function zonedDay(instant: number | Date, timeZone: string): string {
  return zonedDateTime(instant, timeZone).date;
}

/** Null for a day or a time of day that does not exist on any calendar. */
export function zonedDateTimeToInstant(date: string, time: string, timeZone: string): Date | null {
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  const day = dayToUtc(date);
  if (!clock || day === null || Number(clock[1]) > 23 || Number(clock[2]) > 59) return null;
  const wall = day + Number(clock[1]) * 3_600_000 + Number(clock[2]) * 60_000;
  return new Date(wallClockToInstant(wall, timeZone));
}

/** The first instant of a day in `timeZone`; the day need not start at 00:00 there. */
export function startOfZonedDay(date: string, timeZone: string): number {
  const day = dayToUtc(date);
  if (day === null) return Number.NaN;
  return wallClockToInstant(day, timeZone);
}

/** Years a record date may fall in; anything outside is a typing mistake such as `0006`. */
export const MIN_RECORD_YEAR = 1900;
export const MAX_RECORD_YEAR = 2100;

/** True for a real `YYYY-MM-DD` day in a year a record may carry. */
export function isRecordDay(value: unknown): value is string {
  if (typeof value !== "string" || dayToUtc(value) === null) return false;
  const year = Number(value.slice(0, 4));
  return year >= MIN_RECORD_YEAR && year <= MAX_RECORD_YEAR;
}

/** True for a UTC ISO instant on a real day in a year a record may carry. */
export function isRecordInstant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    isRecordDay(value.slice(0, 10))
  );
}

/** An ISO date-time with `Z` or any valid offset as its UTC instant; null when it is not one. */
export function toRecordInstant(value: string): string | null {
  const match =
    /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(?:Z|[+-](\d\d):?(\d\d))$/.exec(value);
  if (!match || !isRecordDay(match[1])) return null;
  const [hour, minute, second, offsetHours, offsetMinutes] = match
    .slice(2)
    .map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (offsetMinutes > 59 || offsetHours * 60 + offsetMinutes > 14 * 60) return null;
  if (value.endsWith("Z") && isRecordInstant(value)) return value;
  const instant = Date.parse(value.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (!Number.isFinite(instant)) return null;
  const iso = new Date(instant).toISOString();
  return isRecordInstant(iso) ? iso : null;
}

/** A day as UTC midnight, or null when it is not a real day. */
function dayToUtc(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00.000Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === date ? at : null;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Instants `[from, before)` of the calendar days `start`..`end` in `timeZone`; bad days are ignored. */
export function zonedDayRange(
  start: string | undefined,
  end: string | undefined,
  timeZone: string,
): { from: Date | null; before: Date | null } {
  const first = start?.slice(0, 10) ?? "";
  const last = end?.slice(0, 10) ?? "";
  return {
    from: dayToUtc(first) === null ? null : new Date(startOfZonedDay(first, timeZone)),
    before: dayToUtc(last) === null ? null : new Date(startOfZonedDay(addDays(last, 1), timeZone)),
  };
}

/** `GMT +3:00` for `timeZone` at `at`. */
export function zoneOffsetLabel(timeZone: string, at: Date): string {
  const minutes = zoneOffsetMinutes(at, timeZone);
  const size = Math.abs(minutes);
  return `GMT ${minutes < 0 ? "-" : "+"}${Math.floor(size / 60)}:${pad(size % 60)}`;
}
