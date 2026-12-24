import { zonedDateTime, zonedDateTimeToInstant } from "@crm/core/format";
import {
  type Criteria,
  type FieldValue,
  type RecordData,
  type RecordService,
  WHOLE_READ_PAGE_SIZE,
} from "@crm/core/records";
import { addDays, dateOrdinal, monthDays, weekDays } from "@/components/calendar/calendar-date";
import type { CalendarMove, CalendarSelection } from "@/components/calendar/calendar-interactions";
import type { CalendarEvent } from "@/components/calendar/layout-timed-events";
import { isoToDateTimeParts } from "@/lib/records/datetime-parts";

export type { CalendarMove, CalendarSelection };
export type CalendarView = "day" | "week" | "month";
export const CALENDAR_VIEWS: readonly CalendarView[] = ["day", "week", "month"];

/** Activities the calendar draws: meetings and appointments with their span, calls at their start, tasks on their due day. */
export type CalendarKind = "meeting" | "call" | "task" | "appointment";
export const CALENDAR_KINDS: readonly CalendarKind[] = ["meeting", "call", "task", "appointment"];
export const CALENDAR_MODULE = {
  meeting: "Events",
  call: "Calls",
  task: "Tasks",
  appointment: "Appointments__s",
} as const;
export const CALENDAR_TAB = {
  meeting: "Meetings",
  call: "Calls",
  task: "Tasks",
  appointment: "Appointments",
} as const;

/** A scheduled call without a duration takes this much room, as the reference draws it. */
export const CALL_SLOT_MINUTES = 15;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export interface CalendarItem extends CalendarEvent {
  kind: CalendarKind;
  recordId: string;
  /** Stored instants (UTC ISO) the item was drawn from. */
  startIso: string;
  endIso: string;
  /** Locked by approval or a lock flag, or only readable by this user: never moved here. */
  locked: boolean;
  /** This user may read the record but not change it. */
  readOnly: boolean;
  /** Part of a repeating series. */
  recurring: boolean;
  /** Finished: a completed task, a completed or cancelled call. */
  done: boolean;
  overdue: boolean;
  modifiedTime: string | null;
  ownerId: string | null;
}

/** A week as people work it. */
export interface WorkWeek {
  /** Sunday 0 … Saturday 6. */
  weekStartsOn: number;
  /** Working days, Sunday 0 … Saturday 6. */
  workDays: readonly number[];
  /** `HH:mm`, start inclusive, end exclusive. */
  workStart: string;
  workEnd: string;
}

/** What one user chose; the rest of the organization is not affected. */
export interface CalendarPreferences extends WorkWeek {
  /** What the calendar shows when it is opened without a choice: the view chosen last. */
  defaultView: CalendarView;
  /** The activities that are drawn; all of them until the person chooses. */
  kinds?: readonly CalendarKind[];
}

/** As observed in the reference: Monday weeks, 09:00–17:00. The working weekdays are a guess. */
export const DEFAULT_CALENDAR_PREFERENCES: CalendarPreferences = {
  weekStartsOn: 1,
  workDays: [1, 2, 3, 4, 5],
  workStart: "09:00",
  workEnd: "17:00",
  defaultView: "day",
};

export function shiftDate(date: string, view: CalendarView, direction: number): string {
  if (view !== "month") return addDays(date, direction * (view === "week" ? 7 : 1));
  const next = new Date(`${date.slice(0, 7)}-01T12:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + direction);
  const last = new Date(next);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return `${next.toISOString().slice(0, 7)}-${String(Math.min(Number(date.slice(8)), last.getUTCDate())).padStart(2, "0")}`;
}

export function visibleRange(date: string, view: CalendarView, weekStartsOn = 1) {
  const days =
    view === "month"
      ? monthDays(date, weekStartsOn).flat()
      : view === "week"
        ? weekDays(date, weekStartsOn)
        : [date];
  return { start: days[0] ?? date, end: addDays(days.at(-1) ?? date, 1) };
}

const text = (value: FieldValue | undefined) => (typeof value === "string" ? value : "");
const ownerOf = (value: FieldValue | undefined) =>
  typeof value === "string"
    ? value
    : value && typeof value === "object" && "id" in value
      ? String(value.id)
      : null;
const recurringOf = (value: FieldValue | undefined) =>
  !!value && typeof value === "object" && !Array.isArray(value) && "RRULE" in value;

/** Wall time `YYYY-MM-DDTHH:mm` of an instant in `timeZone`. */
export function wallTime(instant: number, timeZone: string): string {
  const parts = zonedDateTime(instant, timeZone);
  return `${parts.date}T${parts.time}`;
}

/** The instant of a wall time in `timeZone`. */
export function wallInstant(wall: string, timeZone: string): number {
  const at = zonedDateTimeToInstant(wall.slice(0, 10), wall.slice(11, 16), timeZone);
  if (!at) throw new RangeError("Invalid wall time");
  return at.getTime();
}

/** `mm:ss` (minutes may exceed 59) to milliseconds; null when absent or not that shape. */
export function callDurationMs(value: FieldValue | undefined): number | null {
  if (typeof value !== "string" || !/^\d{1,}:[0-5]\d$/.test(value)) return null;
  const [minutes, seconds] = value.split(":").map(Number);
  return ((minutes ?? 0) * 60 + (seconds ?? 0)) * 1000;
}

function base(record: RecordData, kind: CalendarKind) {
  const { fields } = record;
  return {
    id: `${kind}:${record.id}`,
    kind,
    recordId: record.id,
    locked: fields.Locked__s === true || record.$access === "read",
    readOnly: record.$access === "read",
    recurring: recurringOf(fields.Recurring_Activity),
    modifiedTime: typeof fields.Modified_Time === "string" ? fields.Modified_Time : null,
    ownerId: ownerOf(fields.Owner),
  };
}

/** A meeting as local wall times; null when it has no drawable span. */
export function calendarEvent(record: RecordData, timeZone: string): CalendarItem | null {
  const { fields } = record;
  const allDay = fields.All_day === true;
  const startIso = text(fields.Start_DateTime);
  const endIso = text(fields.End_DateTime);
  const start = isoToDateTimeParts(startIso || null, timeZone, allDay);
  const end = isoToDateTimeParts(endIso || null, timeZone, allDay);
  if (!start.date || !end.date) return null;
  const duration = Date.parse(endIso) - Date.parse(startIso);
  if (duration < 0 || (duration === 0 && !allDay)) return null;
  const item: CalendarItem = {
    ...base(record, "meeting"),
    title: text(fields.Event_Title),
    start: `${start.date}T${allDay ? "00:00" : start.time}`,
    // All-day meetings store an inclusive final day; grids use an exclusive end.
    end: `${allDay ? addDays(end.date, 1) : end.date}T${allDay ? "00:00" : end.time}`,
    allDay,
    startIso,
    endIso,
    done: false,
    overdue: false,
  };
  if (item.end > item.start) return item;
  // Clocks went back during the meeting: it starts and ends on the same reading, or earlier.
  // Draw its real length from the start.
  const shown = new Date(Date.parse(`${item.start}:00Z`) + duration).toISOString();
  return { ...item, end: shown.slice(0, 16) };
}

export function calendarCall(
  record: RecordData,
  timeZone: string,
  now: number,
): CalendarItem | null {
  const { fields } = record;
  const startIso = text(fields.Call_Start_Time);
  const startAt = Date.parse(startIso);
  if (!Number.isFinite(startAt)) return null;
  const length = Math.max(callDurationMs(fields.Call_Duration) ?? 0, CALL_SLOT_MINUTES * MINUTE_MS);
  const status = text(fields.Outgoing_Call_Status);
  const done = status === "Completed" || status === "Cancelled";
  return {
    ...base(record, "call"),
    title: text(fields.Subject),
    start: wallTime(startAt, timeZone),
    end: wallTime(startAt + length, timeZone),
    startIso,
    endIso: new Date(startAt + length).toISOString(),
    done,
    overdue: !done && (status === "Overdue" || (status === "Scheduled" && startAt < now)),
  };
}

/** An appointment with its span; once completed or cancelled it can no longer be moved. */
export function calendarAppointment(record: RecordData, timeZone: string): CalendarItem | null {
  const { fields } = record;
  const status = text(fields.Status);
  const item = calendarEvent(
    {
      ...record,
      fields: {
        ...fields,
        Event_Title: fields.Appointment_Name ?? null,
        Start_DateTime: fields.Appointment_Start_Time ?? null,
        End_DateTime: fields.Appointment_End_Time ?? null,
        All_day: false,
      },
    },
    timeZone,
  );
  const done = status === "Completed" || status === "Cancelled";
  return (
    item && {
      ...item,
      ...base(record, "appointment"),
      locked: item.locked || done,
      done,
      overdue: status === "Overdue",
    }
  );
}

export function calendarTask(record: RecordData, today: string): CalendarItem | null {
  const { fields } = record;
  const due = text(fields.Due_Date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const done = fields.Status === "Completed";
  return {
    ...base(record, "task"),
    title: text(fields.Subject),
    start: `${due}T00:00`,
    end: `${addDays(due, 1)}T00:00`,
    allDay: true,
    startIso: `${due}T00:00:00.000Z`,
    endIso: `${addDays(due, 1)}T00:00:00.000Z`,
    done,
    overdue: !done && due < today,
  };
}

const FIELDS = {
  meeting: [
    "Event_Title",
    "Start_DateTime",
    "End_DateTime",
    "All_day",
    "Owner",
    "Recurring_Activity",
    "Modified_Time",
  ],
  call: [
    "Subject",
    "Call_Start_Time",
    "Call_Duration",
    "Outgoing_Call_Status",
    "Owner",
    "Modified_Time",
  ],
  task: [
    "Subject",
    "Due_Date",
    "Status",
    "Owner",
    "Recurring_Activity",
    "Modified_Time",
    "Locked__s",
  ],
  appointment: [
    "Appointment_Name",
    "Appointment_Start_Time",
    "Appointment_End_Time",
    "Status",
    "Owner",
    "Modified_Time",
    "Locked__s",
  ],
} as const satisfies Record<CalendarKind, readonly string[]>;
const VIEW = {
  meeting: "all-meetings",
  call: "all-calls",
  task: "all-tasks",
  appointment: "all-appointments",
} as const;
const OWNER: Criteria = { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } };

/**
 * Day criteria only narrow what is read: the engine compares whole days, so two days to spare on
 * each side cover every zone, and the exact overlap is checked on the wall times.
 */
function rangeCriteria(kind: CalendarKind, range: { start: string; end: string }): Criteria {
  if (kind === "task")
    return {
      field: "Due_Date",
      comparator: "between",
      value: [range.start, addDays(range.end, -1)],
    };
  if (kind === "call")
    return {
      field: "Call_Start_Time",
      comparator: "between",
      value: [addDays(range.start, -2), addDays(range.end, 2)],
    };
  const [starts, ends] =
    kind === "appointment"
      ? ["Appointment_Start_Time", "Appointment_End_Time"]
      : ["Start_DateTime", "End_DateTime"];
  return {
    groupOperator: "and",
    group: [
      { field: starts, comparator: "less_than", value: addDays(range.end, 2) },
      { field: ends, comparator: "greater_than", value: addDays(range.start, -3) },
    ],
  };
}

async function readAll(
  service: RecordService,
  kind: CalendarKind,
  filters: Criteria,
): Promise<RecordData[]> {
  const records: RecordData[] = [];
  for (let page = 1; ; page++) {
    const result = await service.list(CALENDAR_MODULE[kind], {
      viewId: VIEW[kind],
      page,
      perPage: WHOLE_READ_PAGE_SIZE,
      fields: FIELDS[kind],
      filters,
    });
    records.push(...result.records);
    if (!result.moreRecords) return records;
  }
}

function project(
  record: RecordData,
  kind: CalendarKind,
  timeZone: string,
  now: number,
): CalendarItem | null {
  if (kind === "meeting") return calendarEvent(record, timeZone);
  if (kind === "call") return calendarCall(record, timeZone, now);
  if (kind === "appointment") return calendarAppointment(record, timeZone);
  return calendarTask(record, zonedDateTime(now, timeZone).date);
}

/**
 * The activities overlapping `[range.start, range.end)` through the record port, which applies the
 * reader's access: records they may not see are never returned, so they are never drawn.
 */
export async function loadCalendarItems(
  service: RecordService,
  range: { start: string; end: string },
  timeZone: string,
  options: { mine: boolean; kinds: readonly CalendarKind[]; now?: number },
): Promise<CalendarItem[]> {
  dateOrdinal(range.start);
  dateOrdinal(range.end);
  const now = options.now ?? Date.now();
  const lists = await Promise.all(
    options.kinds.map(async (kind) => {
      const criteria = rangeCriteria(kind, range);
      const records = await readAll(
        service,
        kind,
        options.mine ? { groupOperator: "and", group: [OWNER, criteria] } : criteria,
      );
      return records.flatMap((record) => {
        const item = project(record, kind, timeZone, now);
        return item && item.start < `${range.end}T00:00` && item.end > `${range.start}T00:00`
          ? [item]
          : [];
      });
    }),
  );
  return lists.flat();
}

/** Open tasks due before today, calls still to be made and appointments still to be completed. */
export async function loadOverdueItems(
  service: RecordService,
  timeZone: string,
  options: { mine: boolean; kinds: readonly CalendarKind[]; now?: number },
): Promise<CalendarItem[]> {
  const now = options.now ?? Date.now();
  const today = zonedDateTime(now, timeZone).date;
  const scoped = (criteria: Criteria): Criteria =>
    options.mine ? { groupOperator: "and", group: [OWNER, criteria] } : criteria;
  const lists = await Promise.all([
    options.kinds.includes("task")
      ? readAll(
          service,
          "task",
          scoped({
            groupOperator: "and",
            group: [
              { field: "Due_Date", comparator: "less_than", value: today },
              { field: "Status", comparator: "not_equal", value: "Completed" },
            ],
          }),
        ).then((records) =>
          records.flatMap((record) => project(record, "task", timeZone, now) ?? []),
        )
      : [],
    options.kinds.includes("call")
      ? readAll(
          service,
          "call",
          scoped({ field: "Outgoing_Call_Status", comparator: "equal", value: "Overdue" }),
        ).then((records) =>
          records.flatMap((record) => project(record, "call", timeZone, now) ?? []),
        )
      : [],
    options.kinds.includes("appointment")
      ? readAll(
          service,
          "appointment",
          scoped({ field: "Status", comparator: "equal", value: "Overdue" }),
        ).then((records) =>
          records.flatMap((record) => project(record, "appointment", timeZone, now) ?? []),
        )
      : [],
  ]);
  return lists
    .flat()
    .filter((item) => item.overdue)
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}

/** Address state: view, date, calendar and shown activity types survive reload and Back. */
export interface CalendarLocation {
  view: CalendarView;
  date: string;
  mine: boolean;
  kinds: readonly CalendarKind[];
}

const isDay = (value: string) => {
  try {
    dateOrdinal(value);
    return true;
  } catch {
    return false;
  }
};

export function parseCalendarLocation(
  params: Readonly<Record<string, string | string[] | undefined>>,
  today: string,
  defaultView: CalendarView = "day",
  defaultKinds: readonly CalendarKind[] = CALENDAR_KINDS,
): CalendarLocation {
  const one = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const view = one("view");
  const date = one("date") ?? "";
  const types = one("types");
  const kinds =
    types === undefined
      ? defaultKinds
      : CALENDAR_KINDS.filter((kind) => types.split(",").includes(kind));
  return {
    view: CALENDAR_VIEWS.includes(view as CalendarView) ? (view as CalendarView) : defaultView,
    date: isDay(date) ? date : today,
    mine: one("calendar") !== "all",
    kinds,
  };
}

export function calendarSearch(location: CalendarLocation): string {
  const params = new URLSearchParams();
  params.set("view", location.view);
  params.set("date", location.date);
  if (!location.mine) params.set("calendar", "all");
  if (location.kinds.length !== CALENDAR_KINDS.length)
    params.set("types", CALENDAR_KINDS.filter((kind) => location.kinds.includes(kind)).join(","));
  return `?${params.toString()}`;
}

/**
 * Create-form values of a picked range in `timeZone`. All-day meetings store their first and last
 * day at midnight UTC, like the meeting form; timed ones store the instants of the wall times.
 */
export function selectionValues(
  selection: CalendarSelection,
  timeZone: string,
): { All_day: boolean; Start_DateTime: string; End_DateTime: string } {
  if (selection.allDay)
    return {
      All_day: true,
      Start_DateTime: `${selection.startDay}T00:00:00.000Z`,
      End_DateTime: `${selection.endDay}T00:00:00.000Z`,
    };
  return {
    All_day: false,
    Start_DateTime: new Date(wallInstant(selection.start, timeZone)).toISOString(),
    End_DateTime: new Date(wallInstant(selection.end, timeZone)).toISOString(),
  };
}

/**
 * The fields to write for a move. Only the time fields change, so reminders, participants and
 * everything else stay as they are. Null when nothing would change or the move is impossible.
 */
export function movePatch(
  item: CalendarItem,
  move: CalendarMove,
  timeZone: string,
): Record<string, FieldValue> | null {
  const startAt = Date.parse(item.startIso);
  const endAt = Date.parse(item.endIso);
  if (move.kind === "days") {
    if (move.days === 0) return null;
    if (item.kind === "task") return { Due_Date: addDays(item.start.slice(0, 10), move.days) };
    if (item.allDay)
      return {
        Start_DateTime: new Date(startAt + move.days * DAY_MS).toISOString(),
        End_DateTime: new Date(endAt + move.days * DAY_MS).toISOString(),
      };
    // A timed item keeps its time of day on the new day, whatever the clock change in between.
    const start = `${addDays(item.start.slice(0, 10), move.days)}${item.start.slice(10)}`;
    return movePatch(item, { kind: "time", start }, timeZone);
  }
  if (item.kind === "task" || item.allDay) return null;
  const newStart = wallInstant(move.start, timeZone);
  if (item.kind === "call") {
    if (move.end !== undefined) return null;
    return newStart === startAt ? null : { Call_Start_Time: new Date(newStart).toISOString() };
  }
  if (item.kind === "appointment") {
    // Its length is that of the service.
    if (move.end !== undefined) return null;
    return newStart === startAt
      ? null
      : { Appointment_Start_Time: new Date(newStart).toISOString() };
  }
  const newEnd =
    move.end === undefined ? newStart + (endAt - startAt) : wallInstant(move.end, timeZone);
  if (newEnd <= newStart || (newStart === startAt && newEnd === endAt)) return null;
  return {
    Start_DateTime: new Date(newStart).toISOString(),
    End_DateTime: new Date(newEnd).toISOString(),
  };
}

/** The fields a move changed, for undo: their values before it. */
export function undoPatch(item: CalendarItem, patch: Record<string, FieldValue>) {
  const before: Record<string, FieldValue> = {};
  for (const name of Object.keys(patch)) {
    if (name === "Due_Date") before[name] = item.start.slice(0, 10);
    else if (name === "Call_Start_Time" || name === "Start_DateTime") before[name] = item.startIso;
    else if (name === "End_DateTime") before[name] = item.endIso;
  }
  return before;
}

/** What the calendar shows between two wall times; an all-day end is exclusive, as on the grid. */
export function spanOf(
  values: ReturnType<typeof selectionValues>,
  timeZone: string,
): { allDay: boolean; start: string; end: string } {
  if (values.All_day) {
    const start = values.Start_DateTime.slice(0, 10);
    return {
      allDay: true,
      start: `${start}T00:00`,
      end: `${addDays(values.End_DateTime.slice(0, 10), 1)}T00:00`,
    };
  }
  return {
    allDay: false,
    start: wallTime(Date.parse(values.Start_DateTime), timeZone),
    end: wallTime(Date.parse(values.End_DateTime), timeZone),
  };
}
