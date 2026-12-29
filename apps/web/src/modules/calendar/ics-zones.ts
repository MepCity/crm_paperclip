import { instantOfWallTime } from "@crm/core/time-zone";
import type { Property } from "./ics";

/** One rule of a VTIMEZONE: from each onset on, clocks run `offset` ms ahead of UTC. */
interface Observance {
  /** Onsets as wall time read as UTC: the first one, further dates, and a yearly rule. */
  first: number;
  dates: number[];
  yearly: { month: number; nth: number; weekday: number; until: number } | null;
  offset: number;
  before: number;
}
export type IcsZones = ReadonlyMap<string, { known: string | null; observances: Observance[] }>;

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function wallMs(value: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(value.trim());
  if (!match) return Number.NaN;
  const [, y, mo, d, h, mi, s] = match;
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
}

function offsetMs(value: string | undefined): number {
  const match = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(value?.trim() ?? "");
  if (!match) return Number.NaN;
  const [, sign, h, m, s] = match;
  const ms = (Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

/** The IANA zone a name stands for, also in the long form `/vendor/2026/Europe/Istanbul`. */
export function ianaZone(name: string | undefined): string | null {
  const parts = (name ?? "").split("/").filter(Boolean);
  for (const candidate of [parts.join("/"), parts.slice(-3).join("/"), parts.slice(-2).join("/")]) {
    if (!candidate) continue;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: candidate });
      return candidate;
    } catch {}
  }
  return null;
}

function yearlyRule(value: string | undefined): Observance["yearly"] {
  if (!value) return null;
  const parts = new Map(
    value.split(";").map((part) => part.trim().toUpperCase().split("=") as [string, string]),
  );
  const day = /^([+-]?[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.exec(parts.get("BYDAY") ?? "");
  const month = Number(parts.get("BYMONTH"));
  if (parts.get("FREQ") !== "YEARLY" || !day || !(month >= 1 && month <= 12)) return null;
  const until = parts.get("UNTIL");
  return {
    month,
    nth: Number(day[1]),
    weekday: WEEKDAYS.indexOf(day[2] ?? ""),
    until: until ? wallMs(until.includes("T") ? until : `${until}T235959`) : Number.NaN,
  };
}

/** The onset of a yearly rule in one year, at the time of day of its first onset. */
function onsetIn(year: number, rule: NonNullable<Observance["yearly"]>, first: number): number {
  const last = new Date(Date.UTC(year, rule.month, 0)).getUTCDate();
  const weekdayOf = (day: number) => new Date(Date.UTC(year, rule.month - 1, day)).getUTCDay();
  const day =
    rule.nth > 0
      ? 1 + ((rule.weekday - weekdayOf(1) + 7) % 7) + (rule.nth - 1) * 7
      : last - ((weekdayOf(last) - rule.weekday + 7) % 7) + (rule.nth + 1) * 7;
  // A fifth weekday some months do not have falls back to the last one.
  return Date.UTC(year, rule.month - 1, day > last ? day - 7 : day) + (first % 86_400_000);
}

/** The time zones a calendar file defines itself, as Outlook does under names of its own. */
export function readIcsZones(
  lines: readonly string[],
  parseLine: (line: string) => Property | null,
): IcsZones {
  const zones = new Map<string, { known: string | null; observances: Observance[] }>();
  let zone: { names: string[]; observances: Observance[] } | null = null;
  let part: Map<string, string> | null = null;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VTIMEZONE") zone = { names: [], observances: [] };
    if (!zone) continue;
    if (upper === "END:VTIMEZONE") {
      const [id] = zone.names;
      const known = zone.names.map(ianaZone).find(Boolean) ?? null;
      if (id) zones.set(id, { known, observances: zone.observances });
      zone = null;
      part = null;
    } else if (upper === "BEGIN:STANDARD" || upper === "BEGIN:DAYLIGHT") part = new Map();
    else if (upper === "END:STANDARD" || upper === "END:DAYLIGHT") {
      const observance = {
        // Outlook starts in 1601; the remainder below needs a day-aligned positive time.
        first: wallMs(part?.get("DTSTART") ?? ""),
        dates: (part?.get("RDATE") ?? "").split(",").map(wallMs).filter(Number.isFinite),
        yearly: yearlyRule(part?.get("RRULE")),
        offset: offsetMs(part?.get("TZOFFSETTO")),
        before: offsetMs(part?.get("TZOFFSETFROM")),
      };
      if (Number.isFinite(observance.first) && Number.isFinite(observance.offset))
        zone.observances.push(observance);
      part = null;
    } else {
      const property = parseLine(line);
      if (!property) continue;
      if (part) {
        const before = property.name === "RDATE" ? part.get("RDATE") : undefined;
        part.set(property.name, before ? `${before},${property.value}` : property.value);
      } else if (property.name === "TZID") zone.names.unshift(property.value.trim());
      else if (property.name === "X-LIC-LOCATION") zone.names.push(property.value.trim());
    }
  }
  return zones;
}

/** The offset the zone's own rules give at a wall time; null when it has none. */
function ownOffset(wall: number, observances: readonly Observance[]): number | null {
  let best: { onset: number; offset: number } | null = null;
  const year = new Date(wall).getUTCFullYear();
  for (const observance of observances) {
    const { first, dates, yearly, offset } = observance;
    const timeOfDay = ((first % 86_400_000) + 86_400_000) % 86_400_000;
    const onsets = [first, ...dates];
    if (yearly)
      for (const candidate of [year - 1, year]) {
        const onset = onsetIn(candidate, yearly, timeOfDay);
        if (onset >= first && !(onset > yearly.until)) onsets.push(onset);
      }
    for (const onset of onsets)
      if (onset <= wall && (!best || onset > best.onset)) best = { onset, offset };
  }
  if (best) return best.offset;
  const earliest = [...observances].sort((a, b) => a.first - b.first)[0];
  return earliest && Number.isFinite(earliest.before) ? earliest.before : null;
}

/** A clock: its zone when that has a name everybody knows, and which instant (ms) a reading is. */
export interface IcsClock {
  zone: string | null;
  /** Of a `YYYY-MM-DDTHH:mm` wall time. */
  instantOf(wall: string): number;
}

/** Every date of a series is read on its clock, so each reading is worked out once. */
export function clockOfZone(zone: string): IcsClock {
  const known = new Map<string, number>();
  return {
    zone,
    instantOf(wall) {
      let at = known.get(wall);
      if (at === undefined) {
        at = instantOfWallTime(wall, zone).getTime();
        known.set(wall, at);
      }
      return at;
    },
  };
}

/** The clocks a file names, each made once; `fallbackZone` is the one of times without a zone. */
export function icsClocks(
  fallbackZone: string,
  zones: IcsZones,
): (name: string | undefined) => IcsClock {
  const clocks = new Map<string | undefined, IcsClock>();
  return (name) => {
    let clock = clocks.get(name);
    if (!clock) {
      const defined = name === undefined ? undefined : zones.get(name);
      const known = defined?.known ?? ianaZone(name);
      const fallback = clockOfZone(known ?? fallbackZone);
      clock =
        known || !defined
          ? fallback
          : {
              zone: null,
              instantOf(wall) {
                const asUtc = Date.parse(`${wall}:00.000Z`);
                const offset = ownOffset(asUtc, defined.observances);
                return offset === null ? fallback.instantOf(wall) : asUtc - offset;
              },
            };
      clocks.set(name, clock);
    }
    return clock;
  };
}
