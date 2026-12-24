import { randomUUID } from "node:crypto";
import type { RecordData, RecordService } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, test, vi } from "vitest";
import {
  type CalendarItem,
  calendarAppointment,
  calendarCall,
  calendarEvent,
  calendarSearch,
  calendarTask,
  loadCalendarItems,
  loadOverdueItems,
  movePatch,
  parseCalendarLocation,
  selectionValues,
  shiftDate,
  undoPatch,
  visibleRange,
} from "./calendar-model";
import { validCalendarPreferences } from "./preferences";

const ZONE = "Europe/Istanbul";
const NOW = Date.parse("2026-01-31T12:00:00Z");
const record = (id: string, fields = {}): RecordData => ({
  id,
  fields: {
    Event_Title: "Planning",
    Start_DateTime: "2026-01-31T09:00:00Z",
    End_DateTime: "2026-01-31T10:00:00Z",
    ...fields,
  },
});
const meeting = (fields = {}) => calendarEvent(record("m", fields), ZONE) as CalendarItem;

test("month navigation clamps leap days and crosses years without skipping months", () => {
  expect(shiftDate("2026-01-31", "month", 1)).toBe("2026-02-28");
  expect(shiftDate("2024-01-31", "month", 1)).toBe("2024-02-29");
  expect(shiftDate("2026-01-31", "month", -1)).toBe("2025-12-31");
  expect(shiftDate("2026-12-31", "day", 1)).toBe("2027-01-01");
  expect(shiftDate("2026-12-31", "week", 1)).toBe("2027-01-07");
  expect(visibleRange("2026-01-31", "week")).toEqual({ start: "2026-01-26", end: "2026-02-02" });
  expect(visibleRange("2026-01-31", "month")).toEqual({ start: "2025-12-29", end: "2026-02-09" });
  // A Sunday week start from the preferences moves the visible week.
  expect(visibleRange("2026-01-31", "week", 0)).toEqual({ start: "2026-01-25", end: "2026-02-01" });
});

test("all-day dates stay stable and inclusive stored end becomes exclusive", () => {
  expect(
    calendarEvent(
      record("all", {
        All_day: true,
        Start_DateTime: "2026-01-31T00:00:00Z",
        End_DateTime: "2026-02-01T23:59:59Z",
      }),
      ZONE,
    ),
  ).toMatchObject({ start: "2026-01-31T00:00", end: "2026-02-02T00:00", allDay: true });
  expect(calendarEvent(record("invalid", { Start_DateTime: "invalid" }), ZONE)).toBeNull();
  expect(calendarEvent(record("zero", { End_DateTime: "2026-01-31T09:00:00Z" }), ZONE)).toBeNull();
});

test("calls take their duration or a quarter hour; tasks sit on their due day", () => {
  const call = (fields = {}) =>
    calendarCall(
      {
        id: "c",
        fields: {
          Subject: "Follow up",
          Call_Start_Time: "2026-01-31T21:50:00Z",
          Outgoing_Call_Status: "Scheduled",
          ...fields,
        },
      },
      ZONE,
      NOW,
    );
  expect(call()).toMatchObject({
    id: "call:c",
    kind: "call",
    start: "2026-02-01T00:50",
    end: "2026-02-01T01:05",
    overdue: false,
    done: false,
  });
  expect(call({ Call_Duration: "45:00" })).toMatchObject({ end: "2026-02-01T01:35" });
  expect(call({ Call_Start_Time: "2026-01-30T09:00:00Z" })).toMatchObject({ overdue: true });
  expect(call({ Outgoing_Call_Status: "Completed" })).toMatchObject({ done: true, overdue: false });
  expect(call({ Call_Start_Time: null })).toBeNull();
  const task = (fields = {}) =>
    calendarTask(
      { id: "t", fields: { Subject: "Send offer", Due_Date: "2026-01-30", ...fields } },
      "2026-01-31",
    );
  expect(task()).toMatchObject({
    id: "task:t",
    allDay: true,
    start: "2026-01-30T00:00",
    end: "2026-01-31T00:00",
    overdue: true,
  });
  expect(task({ Status: "Completed" })).toMatchObject({ done: true, overdue: false });
  expect(task({ Locked__s: true })).toMatchObject({ locked: true });
  expect(calendarTask({ id: "t", fields: {}, $access: "read" }, "2026-01-31")).toBeNull();
  expect(
    calendarTask({ id: "t", fields: { Due_Date: "2026-01-30" }, $access: "read" }, "2026-01-31"),
  ).toMatchObject({ locked: true, readOnly: true });
});

test("loads every record page of each type, scoped to the user and overlapping the range", async () => {
  const list = vi.fn(async (module: string, query: { page: number }) => {
    if (module === "Events")
      return query.page === 1
        ? {
            records: [
              record("outside", {
                Start_DateTime: "2025-01-01T00:00:00Z",
                End_DateTime: "2025-01-01T01:00:00Z",
              }),
            ],
            moreRecords: true,
          }
        : { records: [record("inside")], moreRecords: false };
    if (module === "Calls")
      return {
        records: [{ id: "call", fields: { Call_Start_Time: "2026-01-15T09:00:00Z" } }],
        moreRecords: false,
      };
    return { records: [{ id: "task", fields: { Due_Date: "2026-01-20" } }], moreRecords: false };
  });
  const service = { list } as unknown as RecordService;
  const range = { start: "2026-01-01", end: "2026-02-01" };
  const items = await loadCalendarItems(service, range, ZONE, {
    mine: true,
    kinds: ["meeting", "call", "task"],
    now: NOW,
  });
  expect(items.map((item) => item.id).sort()).toEqual(["call:call", "meeting:inside", "task:task"]);
  // Types load side by side, so only the arguments are fixed, not the order.
  expect(list).toHaveBeenCalledWith(
    "Events",
    expect.objectContaining({
      page: 2,
      filters: expect.objectContaining({
        groupOperator: "and",
        group: expect.arrayContaining([
          { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
        ]),
      }),
    }),
  );
  list.mockClear();
  await loadCalendarItems(service, range, ZONE, { mine: false, kinds: ["call"], now: NOW });
  expect(list).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledWith(
    "Calls",
    expect.objectContaining({
      filters: {
        field: "Call_Start_Time",
        comparator: "between",
        value: ["2025-12-30", "2026-02-03"],
      },
    }),
  );
});

test("calendar queries satisfy the fixture port contract for every type and both scopes", async () => {
  const service = createFixtureRecordService(
    {
      orgId: randomUUID(),
      orgSlug: "calendar-test",
      orgName: "Calendar Test",
      userId: "calendar-user",
      role: "admin",
    },
    { now: () => new Date("2026-01-15T12:00:00Z") },
  );
  const range = { start: "2026-01-01", end: "2026-02-01" };
  const now = Date.parse("2026-01-15T12:00:00Z");
  const list = vi.spyOn(service, "list");
  const meetings = await loadCalendarItems(service, range, ZONE, {
    mine: false,
    kinds: ["meeting"],
    now,
  });
  expect(meetings).toHaveLength(250);
  // Every page is a search of its own: a busy month must not become dozens of requests.
  expect(list).toHaveBeenCalledTimes(1);
  const page = { viewId: "all-meetings", page: 1, perPage: 500 };
  await expect(service.list("Events", page)).rejects.toThrow();
  const all = await loadCalendarItems(service, range, ZONE, {
    mine: true,
    kinds: ["meeting", "call", "task"],
    now,
  });
  expect(new Set(all.map((item) => item.kind))).toEqual(new Set(["meeting", "call", "task"]));
  const overdue = await loadOverdueItems(service, ZONE, {
    mine: false,
    kinds: ["call", "task"],
    now,
  });
  expect(overdue.length).toBeGreaterThan(0);
  expect(overdue.every((item) => item.overdue && item.kind !== "meeting")).toBe(true);
  expect(await loadOverdueItems(service, ZONE, { mine: false, kinds: ["meeting"], now })).toEqual(
    [],
  );
});

test("a meeting sits on the day and hour of the given zone", () => {
  const late = record("late", {
    Start_DateTime: "2026-01-31T21:30:00Z",
    End_DateTime: "2026-01-31T22:30:00Z",
  });
  expect(calendarEvent(late, ZONE)).toMatchObject({
    start: "2026-02-01T00:30",
    end: "2026-02-01T01:30",
  });
  expect(calendarEvent(late, "America/New_York")).toMatchObject({ start: "2026-01-31T16:30" });
});

test("a meeting during the New York clock change stays on the calendar with its real length", () => {
  // 01:30 EDT to 01:15 EST: 45 minutes, although the clock reads earlier at the end.
  expect(
    calendarEvent(
      record("fall-back", {
        Start_DateTime: "2026-11-01T05:30:00Z",
        End_DateTime: "2026-11-01T06:15:00Z",
      }),
      "America/New_York",
    ),
  ).toMatchObject({ start: "2026-11-01T01:30", end: "2026-11-01T02:15" });
});

test("a picked range becomes form values in the reader's zone, across midnight too", () => {
  expect(
    selectionValues({ allDay: false, start: "2026-01-31T23:30", end: "2026-02-01T00:30" }, ZONE),
  ).toEqual({
    All_day: false,
    Start_DateTime: "2026-01-31T20:30:00.000Z",
    End_DateTime: "2026-01-31T21:30:00.000Z",
  });
  expect(
    selectionValues(
      { allDay: false, start: "2026-01-31T23:30", end: "2026-02-01T00:30" },
      "America/New_York",
    ).Start_DateTime,
  ).toBe("2026-02-01T04:30:00.000Z");
  expect(
    selectionValues({ allDay: true, startDay: "2026-02-02", endDay: "2026-02-04" }, ZONE),
  ).toEqual({
    All_day: true,
    Start_DateTime: "2026-02-02T00:00:00.000Z",
    End_DateTime: "2026-02-04T00:00:00.000Z",
  });
});

test("a move writes only the time fields, and undo restores exactly those", () => {
  const item = meeting();
  // 12:00–13:00 Istanbul, moved to 15:30 the next day; the length stays.
  const later = movePatch(item, { kind: "time", start: "2026-02-01T15:30" }, ZONE);
  expect(later).toEqual({
    Start_DateTime: "2026-02-01T12:30:00.000Z",
    End_DateTime: "2026-02-01T13:30:00.000Z",
  });
  expect(undoPatch(item, later ?? {})).toEqual({
    Start_DateTime: "2026-01-31T09:00:00Z",
    End_DateTime: "2026-01-31T10:00:00Z",
  });
  expect(
    movePatch(item, { kind: "time", start: item.start, end: "2026-01-31T13:45" }, ZONE),
  ).toEqual({
    Start_DateTime: "2026-01-31T09:00:00.000Z",
    End_DateTime: "2026-01-31T10:45:00.000Z",
  });
  expect(movePatch(item, { kind: "time", start: item.start }, ZONE)).toBeNull();
  expect(movePatch(item, { kind: "time", start: item.start, end: item.start }, ZONE)).toBeNull();
  // A day move keeps the wall time, also across a clock change.
  const nyc = calendarEvent(
    record("dst", {
      Start_DateTime: "2026-03-07T14:00:00Z",
      End_DateTime: "2026-03-07T15:00:00Z",
    }),
    "America/New_York",
  ) as CalendarItem;
  expect(movePatch(nyc, { kind: "days", days: 1 }, "America/New_York")).toEqual({
    Start_DateTime: "2026-03-08T13:00:00.000Z",
    End_DateTime: "2026-03-08T14:00:00.000Z",
  });
  const allDay = meeting({
    All_day: true,
    Start_DateTime: "2026-01-31T00:00:00Z",
    End_DateTime: "2026-01-31T23:59:59Z",
  });
  expect(movePatch(allDay, { kind: "days", days: 2 }, ZONE)).toEqual({
    Start_DateTime: "2026-02-02T00:00:00.000Z",
    End_DateTime: "2026-02-02T23:59:59.000Z",
  });
  expect(movePatch(allDay, { kind: "time", start: "2026-01-31T10:00" }, ZONE)).toBeNull();
  const call = calendarCall(
    { id: "c", fields: { Call_Start_Time: "2026-01-31T09:00:00Z" } },
    ZONE,
    NOW,
  ) as CalendarItem;
  expect(movePatch(call, { kind: "time", start: "2026-01-31T13:00" }, ZONE)).toEqual({
    Call_Start_Time: "2026-01-31T10:00:00.000Z",
  });
  expect(
    movePatch(call, { kind: "time", start: call.start, end: "2026-01-31T14:00" }, ZONE),
  ).toBeNull();
  const task = calendarTask(
    { id: "t", fields: { Due_Date: "2026-01-30" } },
    "2026-01-31",
  ) as CalendarItem;
  const due = movePatch(task, { kind: "days", days: -3 }, ZONE);
  expect(due).toEqual({ Due_Date: "2026-01-27" });
  expect(undoPatch(task, due ?? {})).toEqual({ Due_Date: "2026-01-30" });
});

test("the address keeps view, date, calendar and types, and rejects what it cannot show", () => {
  const location = parseCalendarLocation(
    { view: "month", date: "2026-02-28", calendar: "all", types: "call,task" },
    "2026-01-31",
  );
  expect(location).toEqual({
    view: "month",
    date: "2026-02-28",
    mine: false,
    kinds: ["call", "task"],
  });
  expect(
    parseCalendarLocation(Object.fromEntries(new URLSearchParams(calendarSearch(location))), "x"),
  ).toEqual(location);
  expect(parseCalendarLocation({ view: "year", date: "2026-02-30" }, "2026-01-31")).toEqual({
    view: "day",
    date: "2026-01-31",
    mine: true,
    kinds: ["meeting", "call", "task", "appointment"],
  });
  expect(
    calendarSearch({
      view: "day",
      date: "2026-01-31",
      mine: true,
      kinds: ["meeting", "call", "task", "appointment"],
    }),
  ).toBe("?view=day&date=2026-01-31");
  expect(parseCalendarLocation({}, "2026-01-31", "month").view).toBe("month");
  expect(parseCalendarLocation({ types: "" }, "2026-01-31").kinds).toEqual([]);
});

test("preferences accept only hours and days a user could choose", () => {
  const good = {
    weekStartsOn: 0,
    workDays: [5, 1, 1],
    workStart: "08:00",
    workEnd: "24:00",
    defaultView: "week",
  };
  expect(validCalendarPreferences(good)).toEqual({ ...good, workDays: [1, 5] });
  for (const bad of [
    { ...good, weekStartsOn: 7 },
    { ...good, defaultView: "year" },
    { ...good, workDays: [] },
    { ...good, workDays: [8] },
    { ...good, workStart: "8:00" },
    { ...good, workStart: "18:00", workEnd: "09:00" },
    null,
  ])
    expect(validCalendarPreferences(bad)).toBeNull();
});

test("an appointment keeps the length of its service and is fixed once it is over", () => {
  const appointment = (Status: string) =>
    calendarAppointment(
      {
        id: "a",
        fields: {
          Appointment_Name: "Visit",
          Appointment_Start_Time: "2026-03-28T07:00:00Z",
          Appointment_End_Time: "2026-03-28T08:00:00Z",
          Status,
        },
      },
      "Europe/Berlin",
    ) as CalendarItem;
  const open = appointment("Overdue");
  expect(open).toMatchObject({
    title: "Visit",
    start: "2026-03-28T08:00",
    end: "2026-03-28T09:00",
    overdue: true,
    locked: false,
  });
  // The next day is the first of summer time: eight o'clock stays eight o'clock.
  expect(movePatch(open, { kind: "days", days: 1 }, "Europe/Berlin")).toEqual({
    Appointment_Start_Time: "2026-03-29T06:00:00.000Z",
  });
  expect(
    movePatch(
      open,
      { kind: "time", start: "2026-03-28T08:00", end: "2026-03-28T11:00" },
      "Europe/Berlin",
    ),
  ).toBeNull();
  for (const status of ["Completed", "Cancelled"])
    expect(appointment(status)).toMatchObject({ done: true, locked: true, overdue: false });
});
