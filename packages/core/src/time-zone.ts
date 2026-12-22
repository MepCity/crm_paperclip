/** Zone of an organization that has not chosen one. */
export const DEFAULT_TIME_ZONE = "Europe/Istanbul";

const offsetFormats = new Map<string, Intl.DateTimeFormat>();
/** Offset of `timeZone` from UTC, in minutes, at the given instant. */
function zoneOffsetMinutes(instant: number, timeZone: string): number {
  let format = offsetFormats.get(timeZone);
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
    offsetFormats.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const local = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return Math.round((local - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** True when the runtime knows the IANA zone. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The instant at which a zone's wall clock shows the given fields. The offset is solved from the
 * zone rules, so the result is right on both sides of a daylight-saving change; a wall time that
 * does not exist (clock moved forward) resolves to the instant just after the change.
 */
export function wallClockToInstant(wall: number, timeZone: string): number {
  let instant = wall - zoneOffsetMinutes(wall, timeZone) * 60_000;
  instant = wall - zoneOffsetMinutes(instant, timeZone) * 60_000;
  return wall - zoneOffsetMinutes(instant, timeZone) * 60_000;
}

/** Wall clock of `instant` in `timeZone`, as `YYYY-MM-DDTHH:mm`. */
export function wallTimeOf(instant: Date, timeZone: string): string {
  const time = instant.getTime();
  return new Date(time + zoneOffsetMinutes(time, timeZone) * 60_000).toISOString().slice(0, 16);
}

/** The instant a `YYYY-MM-DDTHH:mm` wall clock of `timeZone` stands for. */
export function instantOfWallTime(wall: string, timeZone: string): Date {
  return new Date(wallClockToInstant(Date.parse(`${wall}:00.000Z`), timeZone));
}

/** `days` calendar days later at the same wall-clock time, also across a daylight-saving change. */
export function addZonedDays(from: Date, days: number, timeZone: string): Date {
  const offset = zoneOffsetMinutes(from.getTime(), timeZone) * 60_000;
  return new Date(wallClockToInstant(from.getTime() + offset + days * 86_400_000, timeZone));
}

export type OrganizationTimeZoneSource = (orgId: string) => Promise<string> | string;

// On globalThis because a bundler can load this module more than once in one server process.
const sourceKey = Symbol.for("crm.organizationTimeZoneSource");
const runtime = globalThis as typeof globalThis & { [sourceKey]?: OrganizationTimeZoneSource };

/** Installed once by the application, next to where the organization's settings are read. */
export function setOrganizationTimeZoneSource(source: OrganizationTimeZoneSource | undefined) {
  runtime[sourceKey] = source;
}

/** The only reader of the organization's zone for time-based work. Never throws. */
export async function organizationTimeZone(orgId: string): Promise<string> {
  try {
    const zone = await runtime[sourceKey]?.(orgId);
    return zone && isValidTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}
