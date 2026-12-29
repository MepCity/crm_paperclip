import { assertSupportedRrule, UnsupportedRecurrenceError } from "../calendar/recurrence";
import type { FieldValue, RecordData } from "../records";
import { APPOINTMENTS } from "../records/booking";
import { addZonedDays, instantOfWallTime, wallTimeOf } from "../time-zone";

/**
 * Stored forms of the Reminder and Repeat fields. Client-safe: forms and record pages read and
 * write the same values the worker acts on.
 *
 * - Tasks: `{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00" }`, or a fixed instant with
 *   `TRIGGER=DATE-TIME:<ISO instant>`. FREQ other than NONE repeats until the task is closed.
 * - Meetings and appointments: a list of such alarms with a duration before the start, `TRIGGER=-PT15M`.
 * - Calls: a picklist value such as `15 mins`.
 */
export type ReminderAction = "EMAIL" | "POPUP" | "EMAILANDPOPUP";
export type ReminderFrequency = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type ReminderTrigger =
  | { kind: "at"; instant: string }
  /** Whole days before the due date, at a wall-clock time. */
  | { kind: "days"; days: number; time: string }
  | { kind: "minutes"; minutes: number };
export interface Alarm {
  frequency: ReminderFrequency;
  action: ReminderAction;
  trigger: ReminderTrigger;
}

export const DEFAULT_REMINDER_TIME = "09:00";
export const REMINDER_ACTIONS = ["POPUP", "EMAIL", "EMAILANDPOPUP"] as const;
export const REMINDER_FREQUENCIES = ["NONE", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
export const REPEAT_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
export const REPEAT_NUMBER_LIMITS = { INTERVAL: 99, COUNT: 999, BYMONTHDAY: 31 } as const;
export type RepeatFrequency = (typeof REPEAT_FREQUENCIES)[number];

const text = (value: unknown, key: string): string | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const inner = (value as Record<string, unknown>)[key];
  return typeof inner === "string" ? inner : null;
};

function parts(value: string): Map<string, string> {
  return new Map(
    value
      .replace(/^(RRULE|ALARM):/i, "")
      .split(";")
      .filter((item) => item.trim())
      .map((item) => {
        const at = item.indexOf("=");
        return [item.slice(0, at).trim().toUpperCase(), item.slice(at + 1).trim()] as const;
      }),
  );
}

/** Reads one stored alarm; null for a value of another shape, which never reminds anyone. */
export function parseAlarm(value: unknown, allowUnfinished = false): Alarm | null {
  const raw = text(value, "ALARM");
  if (!raw) return null;
  const map = parts(raw);
  const action = (map.get("ACTION") ?? "POPUP").toUpperCase().replace(/[^A-Z]/g, "");
  const frequency = (map.get("FREQ") ?? "NONE").toUpperCase();
  const rawTrigger = map.get("TRIGGER") ?? "";
  const trigger =
    allowUnfinished && rawTrigger === "DATE-TIME:"
      ? ({ kind: "at", instant: "" } as const)
      : parseTrigger(rawTrigger, map.get("TIME"), allowUnfinished);
  if (!trigger) return null;
  return {
    trigger,
    action: action.includes("EMAIL")
      ? action.includes("POPUP")
        ? "EMAILANDPOPUP"
        : "EMAIL"
      : "POPUP",
    frequency: REMINDER_FREQUENCIES.find((item) => item === frequency) ?? "NONE",
  };
}

function parseTrigger(
  raw: string,
  time: string | undefined,
  allowUnfinished: boolean,
): ReminderTrigger | null {
  const fixed = /^DATE-TIME:(.+)$/i.exec(raw)?.[1];
  if (fixed) {
    const instant = new Date(fixed);
    return Number.isNaN(instant.getTime()) ? null : { kind: "at", instant: instant.toISOString() };
  }
  const match = /^-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/i.exec(raw);
  if (!match?.slice(1).some((part) => part !== undefined)) return null;
  const [weeks, days, hours, minutes] = match.slice(1).map((item) => Number(item ?? 0)) as [
    number,
    number,
    number,
    number,
  ];
  const wholeDays = weeks * 7 + days;
  const totalMinutes = (wholeDays * 24 + hours) * 60 + minutes;
  if (!Number.isSafeInteger(totalMinutes)) return null;
  if (time !== undefined || (wholeDays > 0 && hours + minutes === 0 && !raw.includes("T"))) {
    // Old reminders with a one-digit hour were delivered at the default time.
    if (time !== undefined && /^\d:[0-5]\d$/.test(time)) time = DEFAULT_REMINDER_TIME;
    if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      return allowUnfinished ? { kind: "days", days: wholeDays, time: "" } : null;
    return { kind: "days", days: wholeDays, time: time ?? DEFAULT_REMINDER_TIME };
  }
  return { kind: "minutes", minutes: totalMinutes };
}

/**
 * An alarm as it is saved: an hour of one digit gets its zero, because in a stored alarm it stands
 * for the default time. An alarm that was `stored` like this before stays what it was.
 */
export function enteredAlarm<T>(value: T, stored?: unknown): T {
  const raw = text(value, "ALARM");
  if (!raw || raw === text(stored, "ALARM")) return value;
  const ALARM = raw.replace(/(?:^|[;:])\s*TIME\s*=\s*(?=\d:)/i, (part) => `${part}0`);
  return ALARM === raw ? value : { ...value, ALARM };
}

export function alarmValue(alarm: Alarm): { ALARM: string } {
  const { trigger } = alarm;
  const when =
    trigger.kind === "at"
      ? `TRIGGER=DATE-TIME:${trigger.instant}`
      : trigger.kind === "days"
        ? `TRIGGER=-P${trigger.days}D;TIME=${trigger.time}`
        : `TRIGGER=-PT${trigger.minutes}M`;
  return { ALARM: `FREQ=${alarm.frequency};ACTION=${alarm.action};${when}` };
}

export type RepeatEnd =
  | { kind: "never" }
  | { kind: "count"; count: number }
  | { kind: "until"; date: string };
export interface Repeat {
  frequency: RepeatFrequency;
  interval: number;
  /** Weekly: the days, as MO…SU. */
  weekdays: readonly string[];
  /** Monthly: a day of the month (-1 = last) or the nth weekday (`1MO`, `-1FR`). */
  monthly: { kind: "day"; day: number } | { kind: "weekday"; value: string } | null;
  end: RepeatEnd;
}

/** The stored rule, or null when the activity does not repeat. */
export function repeatRule(value: unknown): string | null {
  const rule = text(value, "RRULE")
    ?.replace(/^RRULE:/i, "")
    .trim();
  return rule ? rule : null;
}

/** The series an occurrence made by the system belongs to. */
export function repeatSeries(value: unknown): string | null {
  return text(value, "series");
}

export function repeatNumber(raw: string, max: number): number | null {
  const value = Number(raw);
  return /^\d+$/.test(raw.trim()) && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : null;
}

/** The editor keeps invalid number drafts until they are corrected or the repeat is turned off. */
export function parseRepeat(value: unknown, allowUnfinished = false): Repeat | null {
  const rule = repeatRule(value);
  if (!rule) return null;
  if (!allowUnfinished) {
    try {
      assertSupportedRrule(rule);
    } catch (error) {
      if (error instanceof UnsupportedRecurrenceError) return null;
      throw error;
    }
  }
  const map = parts(rule);
  const frequency = REPEAT_FREQUENCIES.find((item) => item === map.get("FREQ")?.toUpperCase());
  if (!frequency) return null;
  const numberOf = (key: keyof typeof REPEAT_NUMBER_LIMITS) => {
    const raw = map.get(key);
    if (raw === undefined) return undefined;
    if (key === "BYMONTHDAY" && /^-0*1$/.test(raw)) return -1;
    const number = key === "BYMONTHDAY" ? raw.replace(/^\+/, "") : raw;
    const max = key === "BYMONTHDAY" ? REPEAT_NUMBER_LIMITS.BYMONTHDAY : Number.POSITIVE_INFINITY;
    return repeatNumber(number, max) ?? Number.NaN;
  };
  const interval = numberOf("INTERVAL") ?? 1;
  const count = numberOf("COUNT");
  const day = numberOf("BYMONTHDAY");
  const until = /^(\d{4})(\d{2})(\d{2})/.exec(map.get("UNTIL") ?? "");
  const days = (map.get("BYDAY") ?? "").toUpperCase().split(",").filter(Boolean);
  return {
    frequency,
    interval,
    weekdays: frequency === "WEEKLY" ? days : [],
    monthly:
      frequency !== "MONTHLY"
        ? null
        : days[0]
          ? { kind: "weekday", value: days[0] }
          : day !== undefined
            ? { kind: "day", day }
            : null,
    end: until
      ? { kind: "until", date: `${until[1]}-${until[2]}-${until[3]}` }
      : count !== undefined
        ? { kind: "count", count }
        : { kind: "never" },
  };
}

export function repeatValue(repeat: Repeat): { RRULE: string } {
  const rule = [`FREQ=${repeat.frequency}`, `INTERVAL=${repeat.interval}`];
  if (repeat.frequency === "WEEKLY" && repeat.weekdays.length)
    rule.push(`BYDAY=${repeat.weekdays.join(",")}`);
  if (repeat.frequency === "MONTHLY" && repeat.monthly)
    rule.push(
      repeat.monthly.kind === "day"
        ? `BYMONTHDAY=${repeat.monthly.day}`
        : `BYDAY=${repeat.monthly.value}`,
    );
  if (repeat.end.kind === "count") rule.push(`COUNT=${repeat.end.count}`);
  if (repeat.end.kind === "until") rule.push(`UNTIL=${repeat.end.date.replaceAll("-", "")}`);
  return { RRULE: rule.join(";") };
}

/** Update the edited parts of a rule while retaining the parts the editor did not touch. */
export function editRepeatValue(value: unknown, repeat: Repeat, changes: Partial<Repeat>) {
  const updated = repeatValue({ ...repeat, ...changes });
  const previous = repeatRule(value);
  if (!previous || (changes.frequency && changes.frequency !== repeat.frequency)) return updated;
  const rule = parts(previous);
  const next = parts(updated.RRULE);
  const replace = (...keys: string[]) => {
    for (const key of keys) {
      const part = next.get(key);
      if (part === undefined) rule.delete(key);
      else rule.set(key, part);
    }
  };
  if (changes.interval !== undefined) replace("INTERVAL");
  if (changes.end) replace("COUNT", "UNTIL");
  if (changes.weekdays) replace("BYDAY");
  if (changes.monthly !== undefined) replace("BYDAY", "BYMONTHDAY", "BYSETPOS");
  return { RRULE: Array.from(rule, ([key, part]) => `${key}=${part}`).join(";") };
}

/** Minutes before a call for its Reminder picklist value; null for none. */
export function callReminderMinutes(value: unknown): number | null {
  const match = /^(\d+)\s*(min|hr|day)/i.exec(typeof value === "string" ? value : "");
  if (!match) return null;
  const unit = { min: 1, hr: 60, day: 1440 }[match[2]?.toLowerCase() as "min" | "hr" | "day"];
  return Number(match[1]) * unit;
}

/** Start of the activity on the organization's wall clock; null while it has no date. */
export function activityWallStart(
  module: string,
  fields: Readonly<Record<string, FieldValue>>,
  timeZone: string,
): string | null {
  if (module === "Tasks") {
    const due = fields.Due_Date;
    return typeof due === "string" && /^\d{4}-\d{2}-\d{2}/.test(due)
      ? `${due.slice(0, 10)}T00:00`
      : null;
  }
  const start =
    fields[
      module === "Events"
        ? "Start_DateTime"
        : module === APPOINTMENTS
          ? "Appointment_Start_Time"
          : "Call_Start_Time"
    ];
  if (typeof start !== "string" || Number.isNaN(Date.parse(start))) return null;
  // An all-day meeting is stored as the UTC midnight of its calendar day.
  return module === "Events" && fields.All_day === true
    ? `${start.slice(0, 10)}T00:00`
    : wallTimeOf(new Date(start), timeZone);
}

export interface PlannedReminder {
  /** Identifies the alarm within the record. */
  slot: string;
  dueAt: Date;
  action: ReminderAction;
  audience: "owner" | "participants";
}

const STEP_DAYS: Partial<Record<ReminderFrequency, number>> = { DAILY: 1, WEEKLY: 7 };

/** First delivery of `alarm` later than `after`. */
function nextDelivery(first: Date, frequency: ReminderFrequency, after: Date, timeZone: string) {
  if (first > after) return first;
  if (frequency === "NONE") return null;
  const days = STEP_DAYS[frequency];
  if (days) {
    const passed = Math.floor((after.getTime() - first.getTime()) / 86_400_000 / days);
    for (let step = Math.max(0, passed - 1); ; step++) {
      const next = addZonedDays(first, step * days, timeZone);
      if (next > after) return next;
    }
  }
  const wall = wallTimeOf(first, timeZone);
  for (let step = 1; ; step++) {
    const months = Number(wall.slice(5, 7)) - 1 + step * (frequency === "MONTHLY" ? 1 : 12);
    const year = Number(wall.slice(0, 4)) + Math.floor(months / 12);
    const last = new Date(Date.UTC(year, (months % 12) + 1, 0)).getUTCDate();
    const day = Math.min(Number(wall.slice(8, 10)), last);
    const date = new Date(Date.UTC(year, months % 12, day)).toISOString().slice(0, 10);
    const next = instantOfWallTime(`${date}${wall.slice(10)}`, timeZone);
    if (next > after) return next;
  }
}

/** The next delivery of every reminder of an open activity after `after`. */
export function planReminders(
  module: string,
  record: RecordData,
  timeZone: string,
  after: Date,
): PlannedReminder[] {
  const { fields } = record;
  const wall = activityWallStart(module, fields, timeZone);
  const start = wall ? instantOfWallTime(wall, timeZone) : null;
  const planned: PlannedReminder[] = [];
  const add = (slot: string, alarm: Alarm | null, audience: PlannedReminder["audience"]) => {
    if (!alarm) return;
    const { trigger } = alarm;
    let first: Date;
    if (trigger.kind === "at") first = new Date(trigger.instant);
    else if (!wall || !start) return;
    else if (trigger.kind === "minutes")
      first = new Date(start.getTime() - trigger.minutes * 60_000);
    else if (module === "Tasks") {
      const day = new Date(Date.parse(`${wall}:00Z`) - trigger.days * 86_400_000).toISOString();
      first = instantOfWallTime(`${day.slice(0, 10)}T${trigger.time}`, timeZone);
    } else first = addZonedDays(start, -trigger.days, timeZone);
    const dueAt = nextDelivery(first, alarm.frequency, after, timeZone);
    if (dueAt) planned.push({ slot, dueAt, action: alarm.action, audience });
  };
  if (module === "Tasks") {
    if (fields.Status !== "Completed") add("owner", parseAlarm(fields.Remind_At), "owner");
  } else if (module === "Events") {
    for (const [name, audience] of [
      ["Remind_At", "owner"],
      ["Remind_Participants", "participants"],
    ] as const) {
      const alarms = fields[name];
      if (Array.isArray(alarms))
        for (const [index, alarm] of alarms.entries())
          add(`${audience}-${index}`, parseAlarm(alarm), audience);
    }
  } else if (module === APPOINTMENTS) {
    // The owner of an appointment is the member who provides it.
    const ended = fields.Status === "Completed" || fields.Status === "Cancelled";
    if (!ended && Array.isArray(fields.Remind_At))
      for (const [index, alarm] of fields.Remind_At.entries())
        add(`owner-${index}`, parseAlarm(alarm), "owner");
  } else if (module === "Calls") {
    const status = fields.Outgoing_Call_Status;
    // A planned call without a time chosen for it still reminds, as it starts.
    const minutes =
      callReminderMinutes(fields.Reminder) ??
      (status === "Scheduled" || status === "Overdue" ? 0 : null);
    if (minutes !== null && status !== "Completed")
      add(
        "owner",
        { frequency: "NONE", action: "POPUP", trigger: { kind: "minutes", minutes } },
        "owner",
      );
  }
  return planned;
}
