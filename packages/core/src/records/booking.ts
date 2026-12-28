import { errorText, ValidationError } from "../errors";
import {
  addDays,
  DEFAULT_ORGANIZATION_TIME_ZONE,
  startOfZonedDay,
  zonedDateTimeToInstant,
  zonedDay,
} from "../format/zone";
import type { FieldValue } from "./contract";

/**
 * When a service can be booked and with whom. Client-safe: the booking window shows the same
 * answer that the server enforces. Days and opening times are those of the organization's zone;
 * every comparison is made on instants, so a clock change never moves or stretches a booking.
 */
export const SERVICES = "Services__s";
export const APPOINTMENTS = "Appointments__s";

/** Modules an appointment can be made for. */
export const APPOINTMENT_PARENTS = ["Contacts", "Leads", "Accounts", "Vendors"] as const;

export const AVAILABILITY_TYPES = [
  "Every Business Day",
  "Specific Date Range",
  "Specific Date(s)",
  "Specific Day(s)",
] as const;
export const AVAILABLE_TIMINGS = ["Same as Business Hours", "Custom Time"] as const;
export const SERVICE_LOCATIONS = [
  "Business Address",
  "Client Address",
  "Business and Client Address",
] as const;
/** By `Date.getUTCDay()`. */
export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
export const CHANGE_REASONS = ["By Customer", "By Team"] as const;
export type ServiceStatus = "Active" | "Scheduled" | "Temporarily Unavailable" | "Not in Use";
export type AppointmentStatus = "Scheduled" | "Overdue" | "Completed" | "Cancelled";

export const MAX_DURATION_MINUTES = 1440;
export const MAX_CUSTOM_TIMINGS = 3;
export const MAX_AVAILABLE_DATES = 100;
export const MAX_RESCHEDULES = 10;

export interface BookingPreferences {
  /** An appointment stays overdue until somebody completes it; off: it completes by itself. */
  requireCompletion: boolean;
  allowOutsideAvailability: boolean;
  /** Only together with `allowOutsideAvailability`. */
  allowOutsideBusinessHours: boolean;
  /** The member of an appointment may read the record it is for. */
  shareRelatedRecord: boolean;
  useJobSheet: boolean;
}
export const DEFAULT_BOOKING_PREFERENCES: BookingPreferences = {
  requireCompletion: true,
  allowOutsideAvailability: false,
  allowOutsideBusinessHours: false,
  shareRelatedRecord: true,
  useJobSheet: false,
};

export function checkedBookingPreferences(input: unknown): BookingPreferences {
  const sent = (input ?? {}) as Record<string, unknown>;
  const names = Object.keys(DEFAULT_BOOKING_PREFERENCES) as (keyof BookingPreferences)[];
  const wrong = [
    ...names.filter((name) => typeof sent[name] !== "boolean"),
    ...Object.keys(sent).filter((name) => !(names as string[]).includes(name)),
  ];
  if (wrong.length)
    throw new ValidationError(
      Object.fromEntries(
        wrong.map((name) => [name, [errorText("chooseOnOrOff", "Choose on or off.")]]),
      ),
    );
  const next = Object.fromEntries(names.map((name) => [name, sent[name]])) as unknown;
  const preferences = next as BookingPreferences;
  return {
    ...preferences,
    allowOutsideBusinessHours:
      preferences.allowOutsideAvailability && preferences.allowOutsideBusinessHours,
  };
}

export interface OpeningHours {
  weekStartsOn: number;
  /** Sunday 0 … Saturday 6. */
  workDays: readonly number[];
  workStart: string;
  /** Up to `24:00`. */
  workEnd: string;
}
/** What the calendar uses until an organization sets its own hours. */
export const DEFAULT_OPENING_HOURS: OpeningHours = {
  weekStartsOn: 1,
  workDays: [1, 2, 3, 4, 5],
  workStart: "09:00",
  workEnd: "17:00",
};
export interface BookingCalendar {
  /** The organization's zone. */
  timeZone: string;
  hours: OpeningHours;
  /** Days nobody works, `YYYY-MM-DD`. */
  holidays: readonly string[];
  /** Times members marked as unavailable, as ISO instants; the end is exclusive. */
  unavailable: readonly { userId: string; startsAt: string; endsAt: string }[];
  businessAddress: string;
}
export const DEFAULT_BOOKING_CALENDAR: BookingCalendar = {
  timeZone: DEFAULT_ORGANIZATION_TIME_ZONE,
  hours: DEFAULT_OPENING_HOURS,
  holidays: [],
  unavailable: [],
  businessAddress: "",
};

export interface BookingSettings {
  preferences: BookingPreferences;
  timeZone: string;
  hours: OpeningHours;
  holidays: readonly string[];
  businessAddress: string;
}
export interface BookingTimesQuery {
  /** ISO instants `[from, to)`, at most 31 days. */
  from: string;
  to: string;
  /** The appointment being moved, which does not stand in its own way. */
  exceptId?: string;
}

type Fields = Readonly<Record<string, FieldValue>>;
/** Instants `[start, end)` in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}
const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

const split = (value: FieldValue | undefined) =>
  typeof value === "string"
    ? value
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
export const formatTimings = (timings: readonly (readonly [string, string])[]) =>
  timings.map(([start, end]) => `${start}-${end}`).join(", ");
const TIMING = /^([01]\d|2[0-3]):([0-5]\d)\s*[-–]\s*(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
/** Null when one of the times cannot be read. */
export function parseTimings(value: FieldValue | undefined): [string, string][] | null {
  const items = split(value);
  if (!items.every((item) => TIMING.test(item))) return null;
  return items
    .map((item) => item.split(/\s*[-–]\s*/) as [string, string])
    .sort((a, b) => a[0].localeCompare(b[0]));
}
/** The chosen days as written, oldest first and each once. */
export const parseDates = (value: FieldValue | undefined): string[] => [
  ...new Set(split(value).sort()),
];
export const memberIdsOf = (value: FieldValue | undefined): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

const weekdayOf = (date: string) => new Date(`${date}T00:00:00.000Z`).getUTCDay();
export const isBusinessDay = (date: string, calendar: BookingCalendar) =>
  calendar.hours.workDays.includes(weekdayOf(date)) && !calendar.holidays.includes(date);

/** Whether the service is offered on a day, before holidays and business days are considered. */
function offersDay(service: Fields, date: string): boolean {
  switch (service.Availability_Type) {
    case "Specific Date Range":
      return date >= String(service.Available_From) && date <= String(service.Available_Till);
    case "Specific Date(s)":
      return parseDates(service.Available_Dates).includes(date);
    case "Specific Day(s)":
      return (
        Array.isArray(service.Available_Weekdays) &&
        service.Available_Weekdays.includes(WEEKDAY_NAMES[weekdayOf(date)] as string)
      );
    default:
      return true;
  }
}

function clockWindow(date: string, start: string, end: string, zone: string): Interval | null {
  const from = zonedDateTimeToInstant(date, start, zone)?.getTime();
  const to =
    end === "24:00"
      ? startOfZonedDay(addDays(date, 1), zone)
      : zonedDateTimeToInstant(date, end, zone)?.getTime();
  return from !== undefined && to !== undefined && to > from ? { start: from, end: to } : null;
}

/** Times that touch are one: a booking may run past midnight where the business is open then. */
function joined(windows: readonly Interval[]): Interval[] {
  const result: Interval[] = [];
  for (const window of [...windows].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && window.start <= last.end) last.end = Math.max(last.end, window.end);
    else result.push({ ...window });
  }
  return result;
}

const daysAround = (range: Interval, zone: string) => {
  const last = addDays(zonedDay(range.end, zone), 1);
  const days: string[] = [];
  for (let day = addDays(zonedDay(range.start, zone), -1); day <= last; day = addDays(day, 1))
    days.push(day);
  return days;
};

/** Opening times of the organization around `range`. */
export function businessWindows(range: Interval, calendar: BookingCalendar): Interval[] {
  const { workStart, workEnd } = calendar.hours;
  return joined(
    daysAround(range, calendar.timeZone).flatMap((date) => {
      const window = isBusinessDay(date, calendar)
        ? clockWindow(date, workStart, workEnd, calendar.timeZone)
        : null;
      return window ? [window] : [];
    }),
  );
}

/** Times the service is offered around `range`; always within the business hours. */
export function serviceWindows(
  service: Fields,
  range: Interval,
  calendar: BookingCalendar,
): Interval[] {
  const business = businessWindows(range, calendar);
  const timings: readonly (readonly [string, string])[] =
    service.Available_Timings === "Custom Time"
      ? (parseTimings(service.Custom_Timings) ?? [])
      : [[calendar.hours.workStart, calendar.hours.workEnd]];
  return joined(
    daysAround(range, calendar.timeZone)
      .filter((date) => offersDay(service, date) && isBusinessDay(date, calendar))
      .flatMap((date) =>
        timings.flatMap(([start, end]) => {
          const window = clockWindow(date, start, end, calendar.timeZone);
          return window
            ? business
                .filter((open) => overlaps(open, window))
                .map((open) => ({
                  start: Math.max(open.start, window.start),
                  end: Math.min(open.end, window.end),
                }))
            : [];
        }),
      ),
  );
}

const instantOf = (value: FieldValue | undefined) =>
  typeof value === "string" && value ? Date.parse(value) : null;

export const isRetired = (service: Fields, at: number) => {
  const from = instantOf(service.Not_In_Use_From);
  return from !== null && at >= from;
};
export function closureOf(service: Fields): Interval | null {
  const start = instantOf(service.Unavailable_From);
  const end = instantOf(service.Unavailable_Till);
  return start !== null && end !== null ? { start, end } : null;
}

export function serviceStatus(service: Fields, now: Date, timeZone: string): ServiceStatus {
  const at = now.getTime();
  if (isRetired(service, at)) return "Not in Use";
  const closure = closureOf(service);
  if (closure && at >= closure.start && at < closure.end) return "Temporarily Unavailable";
  const first =
    service.Availability_Type === "Specific Date Range" ? service.Available_From : undefined;
  return typeof first === "string" && first > zonedDay(now, timeZone) ? "Scheduled" : "Active";
}

export function appointmentInterval(appointment: Fields): Interval | null {
  const start = instantOf(appointment.Appointment_Start_Time);
  const end = instantOf(appointment.Appointment_End_Time);
  return start !== null && end !== null ? { start, end } : null;
}
/** The stored state is Scheduled, Completed or Cancelled; the clock decides the rest. */
export function appointmentStatus(
  appointment: Fields,
  now: Date,
  preferences: Pick<BookingPreferences, "requireCompletion">,
): AppointmentStatus {
  const stored = appointment.Status;
  if (stored === "Completed" || stored === "Cancelled") return stored;
  const interval = appointmentInterval(appointment);
  if (!interval || interval.end > now.getTime()) return "Scheduled";
  return preferences.requireCompletion ? "Overdue" : "Completed";
}

export type BookingRefusal =
  | "serviceNotInUse"
  | "serviceClosed"
  | "serviceUnavailable"
  | "outsideBusinessHours"
  | "memberNotInService"
  | "memberUnavailable"
  | "memberBusy";

/** Why the service cannot be given at this time, whoever gives it; null when it can. */
export function serviceRefusal(
  service: Fields,
  booking: Interval,
  calendar: BookingCalendar,
  preferences: BookingPreferences,
): BookingRefusal | null {
  if (isRetired(service, booking.start)) return "serviceNotInUse";
  const closure = closureOf(service);
  if (closure && overlaps(closure, booking)) return "serviceClosed";
  const within = (windows: readonly Interval[]) =>
    windows.some((window) => booking.start >= window.start && booking.end <= window.end);
  const outside = preferences.allowOutsideAvailability;
  if (
    !(outside && preferences.allowOutsideBusinessHours) &&
    !within(businessWindows(booking, calendar))
  )
    return "outsideBusinessHours";
  if (!outside && !within(serviceWindows(service, booking, calendar))) return "serviceUnavailable";
  return null;
}

/** Why this member cannot give it; `busy` are the member's other appointments. */
export function memberRefusal(
  service: Fields,
  memberId: string,
  booking: Interval,
  calendar: BookingCalendar,
  busy: readonly Interval[],
): BookingRefusal | null {
  if (!memberIdsOf(service.Members).includes(memberId)) return "memberNotInService";
  if (
    calendar.unavailable.some(
      ({ userId, startsAt, endsAt }) =>
        userId === memberId &&
        overlaps({ start: Date.parse(startsAt), end: Date.parse(endsAt) }, booking),
    )
  )
    return "memberUnavailable";
  return busy.some((other) => overlaps(other, booking)) ? "memberBusy" : null;
}

/** A time the service can be booked at, with the members who are free then. */
export interface BookingSlot {
  start: string;
  memberIds: string[];
}

/** Bookable starts within `range`, at most half an hour apart. */
export function bookingSlots(
  service: Fields,
  range: Interval,
  calendar: BookingCalendar,
  busyOf: (memberId: string) => readonly Interval[],
): BookingSlot[] {
  const minutes = Number(service.Duration);
  if (!(minutes > 0)) return [];
  const length = minutes * 60_000;
  const step = Math.min(30, Math.max(5, minutes)) * 60_000;
  const members = memberIdsOf(service.Members).map((id) => ({ id, busy: busyOf(id) }));
  const closure = closureOf(service);
  const slots: BookingSlot[] = [];
  for (const window of serviceWindows(service, range, calendar))
    for (let start = window.start; start + length <= window.end; start += step) {
      const booking = { start, end: start + length };
      if (start < range.start || start >= range.end || isRetired(service, start)) continue;
      if (closure && overlaps(closure, booking)) continue;
      const memberIds = members
        .filter(({ id, busy }) => !memberRefusal(service, id, booking, calendar, busy))
        .map(({ id }) => id);
      if (memberIds.length) slots.push({ start: new Date(start).toISOString(), memberIds });
    }
  return slots;
}

export const CLOSURE_CHOICES = ["day", "tomorrow", "week", "month", "date"] as const;
export type ClosureChoice = (typeof CLOSURE_CHOICES)[number];

/** The moment a service opens again: midnight in the organization's zone after the last day. */
export function closureEnd(
  choice: ClosureChoice,
  now: Date,
  { timeZone, weekStartsOn }: { timeZone: string; weekStartsOn: number },
  lastDay?: string,
): string | null {
  const today = zonedDay(now, timeZone);
  let next: string;
  if (choice === "day") next = addDays(today, 1);
  else if (choice === "tomorrow") next = addDays(today, 2);
  else if (choice === "week")
    next = addDays(today, 7 - ((weekdayOf(today) - weekStartsOn + 7) % 7));
  else if (choice === "month") {
    const [year = 0, month = 0] = today.split("-").map(Number);
    next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  } else if (lastDay && /^\d{4}-\d{2}-\d{2}$/.test(lastDay)) next = addDays(lastDay, 1);
  else return null;
  return new Date(startOfZonedDay(next, timeZone)).toISOString();
}
