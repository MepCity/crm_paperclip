import { wallClockToInstant, zonedDateTime, zoneOffsetMinutes } from "./format/zone";

/** Wall clock of `instant` in `timeZone`, as `YYYY-MM-DDTHH:mm`. */
export function wallTimeOf(instant: Date, timeZone: string): string {
  const { date, time } = zonedDateTime(instant, timeZone);
  return `${date}T${time}`;
}

/** The instant a `YYYY-MM-DDTHH:mm` wall clock of `timeZone` stands for. */
export function instantOfWallTime(wall: string, timeZone: string): Date {
  return new Date(wallClockToInstant(Date.parse(`${wall}:00.000Z`), timeZone));
}

/** `days` calendar days later at the same wall-clock time, also across a daylight-saving change. */
export function addZonedDays(from: Date, days: number, timeZone: string): Date {
  const offset = zoneOffsetMinutes(from, timeZone) * 60_000;
  return new Date(wallClockToInstant(from.getTime() + offset + days * 86_400_000, timeZone));
}
