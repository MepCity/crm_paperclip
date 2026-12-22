import type { FieldValue, RecordData } from "@crm/core/records";
import { addDays } from "@/components/calendar/calendar-date";
import { wallInstant } from "./calendar-model";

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
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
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
    "PRODID:-//MepCity CRM//Calendar//EN",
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

export class IcsError extends Error {
  constructor(readonly reason: "notCalendar" | "tooManyEvents") {
    super(reason);
  }
}

type Property = { name: string; params: Record<string, string>; value: string };

function parseLine(line: string): Property | null {
  // Parameter values may be quoted and contain ":" or ";".
  let index = 0;
  let quoted = false;
  for (; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ":" && !quoted) break;
  }
  if (index >= line.length) return null;
  const [name = "", ...params] = line.slice(0, index).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  return {
    name: name.toUpperCase(),
    params: Object.fromEntries(
      params.map((param) => {
        const [key = "", ...value] = param.split("=");
        return [key.toUpperCase(), value.join("=").replace(/^"|"$/g, "")];
      }),
    ),
    value: line.slice(index + 1),
  };
}

/** A date or date-time property as a UTC instant, or as a day for a DATE value. */
function timeOf(
  property: Property,
  fallbackZone: string,
): { day: string } | { instant: string } | null {
  const value = property.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (property.params.VALUE === "DATE" || date) {
    return date ? { day: `${date[1]}-${date[2]}-${date[3]}` } : null;
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, utc] = match;
  if (utc) return { instant: new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`).toISOString() };
  // A named zone, or a floating time read in the user's own zone.
  const zone = property.params.TZID ?? fallbackZone;
  try {
    const at = wallInstant(`${y}-${mo}-${d}T${h}:${mi}`, zone) + Number(s) * 1000;
    return { instant: new Date(at).toISOString() };
  } catch {
    try {
      const at = wallInstant(`${y}-${mo}-${d}T${h}:${mi}`, fallbackZone) + Number(s) * 1000;
      return { instant: new Date(at).toISOString() };
    } catch {
      return null;
    }
  }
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
 * and floating times in `timeZone` (the user's own). Events without a start are skipped.
 */
export function parseIcs(source: string, timeZone: string): IcsEvent[] {
  const unfolded = source.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "");
  const lines = unfolded.split("\n");
  if (!lines.some((line) => line.trim().toUpperCase() === "BEGIN:VCALENDAR"))
    throw new IcsError("notCalendar");
  const events: IcsEvent[] = [];
  let current: Property[] | null = null;
  let depth = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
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
      const event = eventOf(current, timeZone);
      if (event) events.push(event);
      if (events.length > ICS_MAX_EVENTS) throw new IcsError("tooManyEvents");
      current = null;
    } else if (depth === 0) {
      const property = parseLine(line);
      if (property) current.push(property);
    }
  }
  return events;
}

function eventOf(properties: readonly Property[], timeZone: string): IcsEvent | null {
  const get = (name: string) => properties.find((property) => property.name === name);
  const startProperty = get("DTSTART");
  if (!startProperty) return null;
  const start = timeOf(startProperty, timeZone);
  if (!start) return null;
  const endProperty = get("DTEND");
  const end = endProperty ? timeOf(endProperty, timeZone) : null;
  const duration = get("DURATION");
  const title = unescapeText(get("SUMMARY")?.value ?? "").trim();
  const base = {
    uid: get("UID")?.value.trim() ?? "",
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
  const instant = (iso: string) => (Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : iso);
  return [
    event.title.trim().toLocaleLowerCase(),
    event.allDay,
    instant(event.start),
    instant(event.end),
  ].join("|");
}
