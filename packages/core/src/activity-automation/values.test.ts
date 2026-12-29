import { describe, expect, it } from "vitest";
import type { FieldValue } from "../records";
import {
  alarmValue,
  callReminderMinutes,
  enteredAlarm,
  parseAlarm,
  parseRepeat,
  planReminders,
  repeatValue,
} from "./values";

const ZONE = "Europe/Istanbul";
const plan = (module: string, fields: Record<string, FieldValue>, after: string, zone = ZONE) =>
  planReminders(module, { id: "r1", fields }, zone, new Date(after)).map((item) => [
    item.slot,
    item.dueAt.toISOString(),
    item.action,
  ]);

describe("reminder values", () => {
  it("reads what the forms wrote before the options existed", () => {
    expect(parseAlarm({ ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=-P1D" })).toEqual({
      frequency: "NONE",
      action: "EMAIL",
      trigger: { kind: "days", days: 1, time: "09:00" },
    });
    expect(parseAlarm({ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT1H30M" })?.trigger).toEqual({
      kind: "minutes",
      minutes: 90,
    });
  });

  it.each([null, "x", [], {}, { example: "synthetic" }, { ALARM: "TRIGGER=soon" }])(
    "reminds nobody for %j",
    (value) => expect(parseAlarm(value)).toBeNull(),
  );

  it.each([
    { kind: "at", instant: "2026-12-24T06:30:00.000Z" },
    { kind: "days", days: 3, time: "17:45" },
    { kind: "minutes", minutes: 0 },
  ] as const)("writes %j so that it reads back", (trigger) => {
    const alarm = { frequency: "WEEKLY", action: "EMAILANDPOPUP", trigger } as const;
    expect(parseAlarm(alarmValue(alarm))).toEqual(alarm);
  });

  it("knows the call picklist", () => {
    expect(["none", "5 mins", "1 hrs", "2 days", null].map(callReminderMinutes)).toEqual([
      null,
      5,
      60,
      2880,
      null,
    ]);
  });
});

describe("when a reminder is due", () => {
  it("uses the organization's clock for a task, not UTC", () => {
    const fields = {
      Due_Date: "2026-12-24",
      Status: "Not Started",
      Remind_At: { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00" },
    };
    expect(plan("Tasks", fields, "2026-12-20T00:00:00Z")).toEqual([
      ["owner", "2026-12-23T06:00:00.000Z", "POPUP"],
    ]);
    expect(plan("Tasks", fields, "2026-12-20T00:00:00Z", "America/New_York")).toEqual([
      ["owner", "2026-12-23T14:00:00.000Z", "POPUP"],
    ]);
    expect(plan("Tasks", fields, "2026-12-23T06:00:00Z")).toEqual([]);
    expect(plan("Tasks", { ...fields, Status: "Completed" }, "2026-12-20T00:00:00Z")).toEqual([]);
    expect(plan("Tasks", { ...fields, Due_Date: null }, "2026-12-20T00:00:00Z")).toEqual([]);
  });

  it("still delivers stored reminders with a one-digit hour at the old default time", () => {
    expect(
      plan(
        "Tasks",
        {
          Due_Date: "2027-01-26",
          Remind_At: { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=9:00" },
        },
        "2027-01-24T00:00:00Z",
      ),
    ).toEqual([["owner", "2027-01-25T06:00:00.000Z", "POPUP"]]);
  });

  it("saves a new reminder with its full hour and leaves a stored one alone", () => {
    const alarm = (time: string) => ({ ALARM: `ALARM:FREQ=NONE;TRIGGER=-P1D;TIME=${time}` });
    expect(enteredAlarm(alarm("7:45"))).toEqual(alarm("07:45"));
    expect(enteredAlarm(alarm("7:45"), alarm("8:00"))).toEqual(alarm("07:45"));
    for (const kept of [alarm("17:45"), alarm("07:45"), null, { ALARM: "TRIGGER=-PT15M" }])
      expect(enteredAlarm(kept)).toBe(kept);
    const stored = alarm("7:45");
    expect(enteredAlarm(stored, alarm("7:45"))).toBe(stored);
    // What is no time stays none and is refused.
    expect(parseAlarm(enteredAlarm(alarm("7:5")))).toBeNull();
  });

  it("repeats a task reminder until the task is closed", () => {
    const fields = {
      Due_Date: "2026-01-31",
      Remind_At: { ALARM: "FREQ=MONTHLY;ACTION=POPUP;TRIGGER=-P0D;TIME=10:00" },
    };
    expect(plan("Tasks", fields, "2026-02-01T00:00:00Z")).toEqual([
      ["owner", "2026-02-28T07:00:00.000Z", "POPUP"],
    ]);
    const daily = { ALARM: "FREQ=DAILY;ACTION=POPUP;TRIGGER=-P0D;TIME=10:00" };
    expect(plan("Tasks", { ...fields, Remind_At: daily }, "2026-06-10T08:00:00Z")).toEqual([
      ["owner", "2026-06-11T07:00:00.000Z", "POPUP"],
    ]);
  });

  it("keeps the wall-clock time across a daylight-saving change", () => {
    const fields = {
      Due_Date: "2026-03-28",
      Remind_At: { ALARM: "FREQ=DAILY;ACTION=POPUP;TRIGGER=-P0D;TIME=09:00" },
    };
    expect(plan("Tasks", fields, "2026-03-28T10:00:00Z", "Europe/Berlin")).toEqual([
      ["owner", "2026-03-29T07:00:00.000Z", "POPUP"],
    ]);
  });

  it("counts back from a meeting's start, for the host and for the participants", () => {
    const fields = {
      Start_DateTime: "2026-12-24T09:00:00.000Z",
      Remind_At: [{ ALARM: "ACTION=POPUP;TRIGGER=-PT15M" }, { ALARM: "ACTION=EMAIL;TRIGGER=-P1D" }],
      Remind_Participants: [{ ALARM: "ACTION=EMAIL;TRIGGER=PT0M" }],
    };
    expect(plan("Events", fields, "2026-12-01T00:00:00Z")).toEqual([
      ["owner-0", "2026-12-24T08:45:00.000Z", "POPUP"],
      ["owner-1", "2026-12-23T09:00:00.000Z", "EMAIL"],
      ["participants-0", "2026-12-24T09:00:00.000Z", "EMAIL"],
    ]);
    const allDay = { ...fields, All_day: true, Start_DateTime: "2026-12-24T00:00:00.000Z" };
    expect(plan("Events", allDay, "2026-12-01T00:00:00Z")[0]?.[1]).toBe("2026-12-23T20:45:00.000Z");
  });

  it("follows the call picklist until the call is completed", () => {
    const fields = {
      Call_Start_Time: "2026-12-24T09:00:00.000Z",
      Reminder: "30 mins",
      Outgoing_Call_Status: "Scheduled",
    };
    expect(plan("Calls", fields, "2026-12-01T00:00:00Z")).toEqual([
      ["owner", "2026-12-24T08:30:00.000Z", "POPUP"],
    ]);
    const completed = { ...fields, Outgoing_Call_Status: "Completed" };
    expect(plan("Calls", completed, "2026-12-01T00:00:00Z")).toEqual([]);
  });

  it.each(["none", null])(
    "reminds of a planned call as it starts when %j is chosen",
    (Reminder) => {
      const fields = { Call_Start_Time: "2026-12-24T09:00:00.000Z", Reminder };
      const of = (Outgoing_Call_Status: string | null) =>
        plan("Calls", { ...fields, Outgoing_Call_Status }, "2026-12-01T00:00:00Z");
      expect(of("Scheduled")).toEqual([["owner", "2026-12-24T09:00:00.000Z", "POPUP"]]);
      expect(of("Completed")).toEqual([]);
      expect(of(null)).toEqual([]);
    },
  );
});

describe("repeat values", () => {
  it.each([
    "FREQ=DAILY;INTERVAL=2;COUNT=10",
    "FREQ=DAILY;INTERVAL=100;COUNT=1000",
    "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE;UNTIL=20270131",
    "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1",
    "FREQ=MONTHLY;INTERVAL=3;BYDAY=2TU",
    "FREQ=YEARLY;INTERVAL=1",
  ])("reads and writes %s unchanged", (rule) => {
    const repeat = parseRepeat({ RRULE: rule });
    expect(repeat && repeatValue(repeat)).toEqual({ RRULE: rule });
  });
  it.each([null, {}, { RRULE: "" }, { RRULE: "FREQ=SECONDLY" }])("reads %j as none", (value) =>
    expect(parseRepeat(value)).toBeNull(),
  );
});

it("reminds the member of an appointment until it is completed or cancelled", () => {
  const fields = (Status: string) => ({
    Status,
    Appointment_Start_Time: "2027-01-15T07:00:00.000Z",
    Remind_At: [{ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-PT30M" }],
  });
  const after = "2027-01-14T00:00:00Z";
  expect(plan("Appointments__s", fields("Scheduled"), after)).toEqual([
    ["owner-0", "2027-01-15T06:30:00.000Z", "POPUP"],
  ]);
  for (const status of ["Completed", "Cancelled"])
    expect(plan("Appointments__s", fields(status), after)).toEqual([]);
});
