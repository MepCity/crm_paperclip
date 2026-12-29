import { expandRecurrence, monthlyRuleDay } from "@crm/core/calendar/recurrence";
import { zonedDateTime } from "@crm/core/format";
import type { FieldValue, RecordData } from "@crm/core/records";
import { addDays } from "@/components/calendar/calendar-date";
import { type IcsZones, icsInstant, readIcsZones } from "./ics-zones";

/** A calendar file larger than this is refused before it is read. */
export const ICS_MAX_BYTES = 1_000_000;
/** At most this many events are taken from one file. */
export const ICS_MAX_EVENTS = 500;

/** One event of a calendar file, as meeting fields. Times are UTC instants. */
export interface IcsEvent {
  uid: string;
  title: string;
  allDay: boolean;
  /** Timed: start and end instants. All day: first and last day at 00:00 UTC, as the app saves. */
  start: string;
  end: string;
  location: string | null;
  description: string | null;
  /** The event repeats in the file. */
  repeats: boolean;
  /** Its rule as meetings store it; null when it does not repeat or meetings cannot repeat so. */
  rule: string | null;
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_match, char: string) =>
    char === "n" || char === "N" ? "\n" : char,
  );
}

/** Lines longer than 75 octets continue on the next line after a space (RFC 5545 §3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 75;
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 75) cut -= 1;
    // Never between the two halves of one character, such as an emoji.
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1] ?? "")) cut -= 1;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

const utcStamp = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const dayStamp = (day: string) => day.replace(/-/g, "");

const text = (value: FieldValue | undefined) =>
  typeof value === "string" && value.trim() ? value : null;

/**
 * The user's own meetings as an iCalendar file. Timed meetings are written in UTC, so every
 * calendar shows them at the same moment; all-day meetings are written as dates.
 */
export function meetingsToIcs(meetings: readonly RecordData[], now: Date, host: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Arslanlı CRM//Calendar//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const meeting of meetings) {
    const { fields } = meeting;
    const start = text(fields.Start_DateTime);
    const end = text(fields.End_DateTime) ?? start;
    if (!start || !end) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${meeting.id}@${host}`,
      `DTSTAMP:${utcStamp(now.toISOString())}`,
    );
    if (fields.All_day === true) {
      const first = start.slice(0, 10);
      const last = end.slice(0, 10) < first ? first : end.slice(0, 10);
      lines.push(
        `DTSTART;VALUE=DATE:${dayStamp(first)}`,
        `DTEND;VALUE=DATE:${dayStamp(addDays(last, 1))}`,
      );
    } else lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`);
    lines.push(`SUMMARY:${escapeText(text(fields.Event_Title) ?? "")}`);
    const venue = text(fields.Venue);
    if (venue) lines.push(`LOCATION:${escapeText(venue)}`);
    const description = text(fields.Description);
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** Saves the meetings as a calendar file on the reader's computer. */
export function downloadIcs(meetings: readonly RecordData[], name: string): void {
  const file = meetingsToIcs(meetings, new Date(), window.location.hostname);
  const url = URL.createObjectURL(new Blob([file], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class IcsError extends Error {
  constructor(readonly reason: "notCalendar" | "tooManyEvents") {
    super(reason);
  }
}

export type Property = { name: string; params: Record<string, string>; value: string };

/** Reads one content line, one character at a time: a hostile line must not take quadratic time. */
function parseLine(line: string): Property | null {
  // Parameter values may be quoted and contain ":" or ";".
  const parts: string[] = [];
  let from = 0;
  let index = 0;
  let quoted = false;
  for (; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === ":" || char === ";")) {
      parts.push(line.slice(from, index));
      from = index + 1;
      if (char === ":") break;
    }
  }
  if (index >= line.length) return null;
  const [name = "", ...params] = parts;
  return {
    name: name.trim().toUpperCase(),
    params: Object.fromEntries(
      params.map((param) => {
        const [key = "", ...value] = param.split("=");
        return [key.toUpperCase(), value.join("=").replace(/^"|"$/g, "")];
      }),
    ),
    value: line.slice(index + 1),
  };
}

const realDay = (day: string) => {
  const at = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === day;
};

/** A date or date-time property as a UTC instant, or as a day; null when it is no real time. */
function timeOf(
  property: Property,
  fallbackZone: string,
  zones: IcsZones,
): { day: string } | { instant: string; wallDay: string } | null {
  const value = property.value.trim();
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, utc] = match;
  const day = `${y}-${mo}-${d}`;
  if (!realDay(day)) return null;
  if (h === undefined) return { day };
  if (property.params.VALUE === "DATE") return null;
  // A minute may have a 61st second (leap second); no other part may be out of range.
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 60) return null;
  const wall = `${day}T${h}:${mi}`;
  // UTC, a named zone, or a floating time read in the user's own zone.
  const at = utc
    ? Date.parse(`${wall}:00.000Z`)
    : icsInstant(wall, property.params.TZID, fallbackZone, zones);
  return { instant: new Date(at + Number(s) * 1000).toISOString(), wallDay: day };
}

/** Days and hours of an ISO 8601 duration such as PT1H30M or P1D. */
function durationMs(value: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    value.trim(),
  );
  if (!match) return null;
  const [, sign, w, d, h, m, s] = match;
  const ms =
    ((Number(w ?? 0) * 7 + Number(d ?? 0)) * 86_400 +
      Number(h ?? 0) * 3600 +
      Number(m ?? 0) * 60 +
      Number(s ?? 0)) *
    1000;
  return sign === "-" ? -ms : ms;
}

/**
 * The events of an iCalendar file. Times with Z are UTC, times with TZID are read in that zone
 * and floating times in `timeZone` (the user's own). Cancelled events are left out; events
 * without a readable start are counted in `unreadable`, so nobody misses them silently.
 */
export function readIcs(
  source: string,
  timeZone: string,
): { events: IcsEvent[]; unreadable: number } {
  const unfolded = source.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "");
  const lines = unfolded.split("\n").map((line) => line.trimEnd());
  if (!lines.some((line) => line.toUpperCase() === "BEGIN:VCALENDAR"))
    throw new IcsError("notCalendar");
  const zones = readIcsZones(lines, parseLine);
  const found: Property[][] = [];
  let current: Property[] | null = null;
  let depth = 0;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      current = [];
      depth = 0;
      continue;
    }
    if (!current) continue;
    // Alarms and other parts inside an event have their own properties.
    if (upper.startsWith("BEGIN:")) depth += 1;
    else if (upper.startsWith("END:") && upper !== "END:VEVENT") depth -= 1;
    else if (upper === "END:VEVENT") {
      found.push(current);
      if (found.length > ICS_MAX_EVENTS) throw new IcsError("tooManyEvents");
      current = null;
    } else if (depth === 0) {
      const property = parseLine(line);
      if (property) current.push(property);
    }
  }
  // A series with single dates moved or taken out cannot be kept as one repeating meeting.
  const changed = new Set(
    found.flatMap((properties) =>
      properties.some(({ name }) => name === "RECURRENCE-ID") ? [uidOf(properties)] : [],
    ),
  );
  const planned = found.filter((properties) => !isCancelled(properties));
  const events = planned.flatMap(
    (properties) => eventOf(properties, timeZone, zones, changed) ?? [],
  );
  return { events, unreadable: planned.length - events.length };
}

export const parseIcs = (source: string, timeZone: string) => readIcs(source, timeZone).events;

const isCancelled = (properties: readonly Property[]) =>
  properties
    .find(({ name }) => name === "STATUS")
    ?.value.trim()
    .toUpperCase() === "CANCELLED";

const uidOf = (properties: readonly Property[]) =>
  properties.find(({ name }) => name === "UID")?.value.trim() ?? "";

/** The rule in the form meetings store, or null when they cannot repeat that way. */
function storedRule(
  value: string,
  wallDay: string,
  start: string,
  /** When the meetings start on the user's clock, which decides whether the last day has one. */
  startTime: string,
  timeZone: string,
) {
  const month = Number(wallDay.slice(5, 7));
  const day = Number(wallDay.slice(8, 10));
  const parts = value.split(";").flatMap((part) => {
    const [key = "", raw = ""] = part.trim().toUpperCase().split("=");
    // Yearly files repeat the month and day of the start; meetings take them from the start.
    if (/FREQ=YEARLY/i.test(value)) {
      if (key === "BYMONTH" && Number(raw) === month) return [];
      if (key === "BYMONTHDAY" && Number(raw) === day) return [];
    }
    // The end is a moment in UTC; meetings keep the last day on the user's clock.
    const until = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
    if (key === "UNTIL" && until) {
      const [, y, mo, d, h, mi, s] = until;
      const at = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
      if (Number.isNaN(at.getTime())) return [part];
      const end = zonedDateTime(at, timeZone);
      return [`UNTIL=${dayStamp(end.time < startTime ? addDays(end.date, -1) : end.date)}`];
    }
    return part.trim() ? [part.trim().toUpperCase()] : [];
  });
  const position = parts.indexOf("BYSETPOS=-1");
  const dayList = parts.findIndex((part) => /^BYMONTHDAY=28,29(?:,30(?:,31)?)?$/.test(part));
  const clamped = parts.includes("FREQ=MONTHLY") && position >= 0 && dayList >= 0;
  if (clamped) {
    // The last available day in this range is the same as clamping the largest day.
    parts[dayList] = `BYMONTHDAY=${parts[dayList]?.split(",").at(-1)}`;
    parts.splice(position, 1);
  }
  const ruleFrom = (first: string) => {
    const rule = parts.join(";");
    const monthDay = monthlyRuleDay(rule, Number(first.slice(8, 10)));
    if (clamped || monthDay === undefined || monthDay <= 28) return rule;
    // Standard month dates skip short months. Make the single-day selection explicit.
    const named = parts.some((part) => /^BYMONTHDAY\s*=/.test(part));
    return [rule, ...(named ? [] : [`BYMONTHDAY=${monthDay}`]), "BYSETPOS=1"].join(";");
  };
  try {
    const rule = ruleFrom(start);
    return wallDay === start || sameDates(ruleFrom(wallDay), wallDay, rule, start) ? rule : null;
  } catch {
    return null;
  }
}

/**
 * Whether a rule means the same moments on both calendars, where the file's first day is another
 * one than here: "every Monday" there is not Monday here, and the day after the 30th is now the
 * 31st, now the 1st. The dates of 30 years decide, at most 400 of them.
 */
function sameDates(fileRule: string, fileDay: string, rule: string, day: string): boolean {
  const dates = (rrule: string, first: string) =>
    expandRecurrence({
      rrule,
      start: `${first}T00:00`,
      windowStart: `${first}T00:00`,
      windowEnd: `${Number(first.slice(0, 4)) + 30}-01-01T00:00`,
      maxOccurrences: 400,
    }).map((wall) => wall.slice(0, 10));
  const shift = (Date.parse(day) - Date.parse(fileDay)) / 86_400_000;
  // The last day is already one of this calendar: what comes before it is compared.
  const inFile = dates(fileRule.replace(/;?UNTIL=[^;]*/, ""), fileDay);
  return dates(rule, day).every((date, index) => date === addDays(inFile[index] ?? date, shift));
}

function eventOf(
  properties: readonly Property[],
  timeZone: string,
  zones: IcsZones,
  changed: ReadonlySet<string>,
): IcsEvent | null {
  const get = (name: string) => properties.find((property) => property.name === name);
  const startProperty = get("DTSTART");
  if (!startProperty) return null;
  const start = timeOf(startProperty, timeZone, zones);
  if (!start) return null;
  const endProperty = get("DTEND");
  const end = endProperty ? timeOf(endProperty, timeZone, zones) : null;
  const duration = get("DURATION");
  const title = unescapeText(get("SUMMARY")?.value ?? "").trim();
  const uid = uidOf(properties);
  const recurrence = get("RRULE")?.value.trim();
  const repeats = Boolean(recurrence) || Boolean(get("RDATE"));
  const whole = !get("EXDATE") && !get("RDATE") && !changed.has(uid);
  const here = "day" in start ? null : zonedDateTime(new Date(start.instant), timeZone);
  const wallDay = "day" in start ? start.day : start.wallDay;
  const base = {
    uid,
    repeats,
    rule:
      recurrence && whole
        ? storedRule(recurrence, wallDay, here?.date ?? wallDay, here?.time ?? "", timeZone)
        : null,
    title: title.slice(0, 255),
    location: get("LOCATION") ? unescapeText(get("LOCATION")?.value ?? "").trim() || null : null,
    description: get("DESCRIPTION")
      ? unescapeText(get("DESCRIPTION")?.value ?? "").trim() || null
      : null,
  };
  if ("day" in start) {
    // DTEND of a date is the day after the last one.
    const last = end && "day" in end && end.day > start.day ? addDays(end.day, -1) : start.day;
    return {
      ...base,
      allDay: true,
      start: `${start.day}T00:00:00.000Z`,
      end: `${last}T00:00:00.000Z`,
    };
  }
  const startMs = Date.parse(start.instant);
  let endMs = end && "instant" in end ? Date.parse(end.instant) : Number.NaN;
  if (!Number.isFinite(endMs)) {
    const length = duration ? durationMs(duration.value) : null;
    endMs = startMs + (length !== null && length > 0 ? length : 3_600_000);
  }
  if (endMs < startMs) endMs = startMs;
  return {
    ...base,
    allDay: false,
    start: start.instant,
    end: new Date(endMs).toISOString(),
  };
}

/** The key that makes a second import of the same event a no-op: title, start and end. */
export function eventKey(event: {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}): string {
  // A stored all-day meeting ends one second before midnight, so only its days are compared.
  // Calendar files hold whole seconds, stored meetings may hold milliseconds.
  const moment = (iso: string) => {
    if (event.allDay) return iso.slice(0, 10);
    const at = Date.parse(iso);
    return Number.isFinite(at) ? Math.floor(at / 1000) : iso;
  };
  return [
    event.title.trim().toLocaleLowerCase(),
    event.allDay,
    moment(event.start),
    moment(event.end),
  ].join("|");
}
