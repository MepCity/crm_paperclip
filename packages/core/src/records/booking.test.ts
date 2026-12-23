import { describe, expect, it } from "vitest";
import {
  appointmentStatus,
  type BookingCalendar,
  bookingSlots,
  closureEnd,
  DEFAULT_BOOKING_CALENDAR,
  DEFAULT_BOOKING_PREFERENCES,
  memberRefusal,
  parseTimings,
  serviceRefusal,
  serviceStatus,
  serviceWindows,
} from "./booking";

const service = (extra = {}) => ({
  Duration: 60,
  Members: ["ada", "can"],
  Availability_Type: "Every Business Day",
  Available_Timings: "Same as Business Hours",
  ...extra,
});
const at = (start: string, minutes = 60) => ({
  start: Date.parse(start),
  end: Date.parse(start) + minutes * 60_000,
});
const calendar = (extra: Partial<BookingCalendar> = {}): BookingCalendar => ({
  ...DEFAULT_BOOKING_CALENDAR,
  ...extra,
});
const refusal = (start: string, fields = {}, using = calendar(), preferences = {}, minutes = 60) =>
  serviceRefusal(service(fields), at(start, minutes), using, {
    ...DEFAULT_BOOKING_PREFERENCES,
    ...preferences,
  });

// 2026-12-23 is a Wednesday; Istanbul is three hours ahead of UTC all year.
describe("service availability", () => {
  it("keeps bookings inside the business hours of the organization's zone", () => {
    expect(refusal("2026-12-23T06:00:00Z")).toBeNull();
    expect(refusal("2026-12-23T13:00:00Z")).toBeNull();
    expect(refusal("2026-12-23T05:30:00Z")).toBe("outsideBusinessHours");
    expect(refusal("2026-12-23T13:30:00Z")).toBe("outsideBusinessHours");
    expect(refusal("2026-12-26T08:00:00Z")).toBe("outsideBusinessHours");
    expect(refusal("2026-12-23T08:00:00Z", {}, calendar({ holidays: ["2026-12-23"] }))).toBe(
      "outsideBusinessHours",
    );
  });

  it.each([
    [
      "range",
      {
        Availability_Type: "Specific Date Range",
        Available_From: "2026-12-23",
        Available_Till: "2026-12-24",
      },
    ],
    ["dates", { Availability_Type: "Specific Date(s)", Available_Dates: "2026-12-24, 2026-12-23" }],
    [
      "days",
      { Availability_Type: "Specific Day(s)", Available_Weekdays: ["Wednesday", "Thursday"] },
    ],
  ])("offers a service only on its %s", (_name, fields) => {
    expect(refusal("2026-12-23T08:00:00Z", fields)).toBeNull();
    expect(refusal("2026-12-24T08:00:00Z", fields)).toBeNull();
    expect(refusal("2026-12-25T08:00:00Z", fields)).toBe("serviceUnavailable");
    expect(
      refusal("2026-12-25T08:00:00Z", fields, undefined, { allowOutsideAvailability: true }),
    ).toBeNull();
  });

  it("needs the whole booking inside one custom time", () => {
    const fields = { Available_Timings: "Custom Time", Custom_Timings: "13:00-15:00, 09:00-10:30" };
    expect(refusal("2026-12-23T06:00:00Z", fields)).toBeNull();
    expect(refusal("2026-12-23T07:00:00Z", fields)).toBe("serviceUnavailable");
    expect(refusal("2026-12-23T10:00:00Z", fields)).toBeNull();
  });

  it("needs both preferences to leave the business hours", () => {
    const night = "2026-12-23T20:00:00Z";
    expect(refusal(night, {}, undefined, { allowOutsideAvailability: true })).toBe(
      "outsideBusinessHours",
    );
    expect(refusal(night, {}, undefined, { allowOutsideBusinessHours: true })).toBe(
      "outsideBusinessHours",
    );
    expect(
      refusal(night, {}, undefined, {
        allowOutsideAvailability: true,
        allowOutsideBusinessHours: true,
      }),
    ).toBeNull();
  });

  it("follows a clock change: the same wall-clock time is another instant", () => {
    const berlin = calendar({ timeZone: "Europe/Berlin" });
    // Friday before and Monday after the change of 2027-03-28.
    expect(refusal("2027-03-26T08:00:00Z", {}, berlin)).toBeNull();
    expect(refusal("2027-03-26T07:00:00Z", {}, berlin)).toBe("outsideBusinessHours");
    expect(refusal("2027-03-29T07:00:00Z", {}, berlin)).toBeNull();
    expect(refusal("2027-03-29T15:00:00Z", {}, berlin)).toBe("outsideBusinessHours");
  });

  it("is an hour shorter on the night the clock goes forward and joins open days", () => {
    const open = calendar({
      timeZone: "Europe/Berlin",
      hours: {
        weekStartsOn: 1,
        workDays: [0, 1, 2, 3, 4, 5, 6],
        workStart: "00:00",
        workEnd: "24:00",
      },
    });
    const fields = service({ Available_Timings: "Custom Time", Custom_Timings: "00:00-06:00" });
    const night = serviceWindows(fields, at("2027-03-28T01:00:00Z"), open).find(
      ({ start }) => start === Date.parse("2027-03-27T23:00:00Z"),
    );
    expect(night && night.end - night.start).toBe(5 * 3_600_000);
    expect(refusal("2026-12-23T22:30:00Z", {}, open)).toBeNull();
  });

  it("is never offered while closed or once retired, whatever the preferences", () => {
    const anywhere = { allowOutsideAvailability: true, allowOutsideBusinessHours: true };
    const closed = {
      Unavailable_From: "2026-12-23T07:30:00Z",
      Unavailable_Till: "2026-12-23T10:00:00Z",
    };
    expect(refusal("2026-12-23T07:00:00Z", closed, undefined, anywhere)).toBe("serviceClosed");
    expect(refusal("2026-12-23T10:00:00Z", closed)).toBeNull();
    const retired = { Not_In_Use_From: "2026-12-24T00:00:00Z" };
    expect(refusal("2026-12-23T10:00:00Z", retired)).toBeNull();
    expect(refusal("2026-12-24T10:00:00Z", retired, undefined, anywhere)).toBe("serviceNotInUse");
  });

  it("names the state of a service", () => {
    const status = (fields: object) =>
      serviceStatus(service(fields), new Date("2026-12-23T22:00:00Z"), "Europe/Istanbul");
    expect(status({})).toBe("Active");
    // It is already the 24th in Istanbul.
    const range = { Availability_Type: "Specific Date Range", Available_Till: "2026-12-30" };
    expect(status({ ...range, Available_From: "2026-12-24" })).toBe("Active");
    expect(status({ ...range, Available_From: "2026-12-25" })).toBe("Scheduled");
    expect(
      status({
        Unavailable_From: "2026-12-23T00:00:00Z",
        Unavailable_Till: "2026-12-24T00:00:00Z",
      }),
    ).toBe("Temporarily Unavailable");
    expect(status({ Not_In_Use_From: "2026-12-23T00:00:00Z" })).toBe("Not in Use");
  });
});

describe("members", () => {
  const busy = [at("2026-12-23T08:00:00Z")];
  const away = calendar({
    unavailable: [
      { userId: "ada", startsAt: "2026-12-23T11:00:00.000Z", endsAt: "2026-12-23T12:00:00.000Z" },
    ],
  });
  const check = (member: string, start: string) =>
    memberRefusal(service(), member, at(start), away, busy);

  it("gives one member one appointment at a time; touching ones are fine", () => {
    expect(check("ada", "2026-12-23T07:30:00Z")).toBe("memberBusy");
    expect(check("ada", "2026-12-23T07:00:00Z")).toBeNull();
    expect(check("ada", "2026-12-23T09:00:00Z")).toBeNull();
    expect(check("ada", "2026-12-23T11:30:00Z")).toBe("memberUnavailable");
    expect(check("can", "2026-12-23T11:30:00Z")).toBeNull();
    expect(check("eve", "2026-12-23T09:00:00Z")).toBe("memberNotInService");
  });

  it("lists the free times of a day with who is free", () => {
    const day = {
      start: Date.parse("2026-12-22T21:00:00Z"),
      end: Date.parse("2026-12-23T21:00:00Z"),
    };
    const slots = bookingSlots(service(), day, away, (id) => (id === "ada" ? busy : []));
    expect(slots[0]).toEqual({ start: "2026-12-23T06:00:00.000Z", memberIds: ["ada", "can"] });
    expect(slots.at(-1)?.start).toBe("2026-12-23T13:00:00.000Z");
    expect(slots.find(({ start }) => start === "2026-12-23T08:00:00.000Z")?.memberIds).toEqual([
      "can",
    ]);
    expect(bookingSlots(service(), day, calendar({ holidays: ["2026-12-23"] }), () => [])).toEqual(
      [],
    );
  });
});

it("lets the preference decide what a past appointment is", () => {
  const past = {
    Status: "Scheduled",
    Appointment_Start_Time: "2026-12-23T08:00:00Z",
    Appointment_End_Time: "2026-12-23T09:00:00Z",
  };
  const status = (now: string, requireCompletion: boolean, fields = past) =>
    appointmentStatus(fields, new Date(now), { requireCompletion });
  expect(status("2026-12-23T08:59:00Z", true)).toBe("Scheduled");
  expect(status("2026-12-23T09:00:00Z", true)).toBe("Overdue");
  expect(status("2026-12-23T09:00:00Z", false)).toBe("Completed");
  expect(status("2026-12-23T09:00:00Z", true, { ...past, Status: "Cancelled" })).toBe("Cancelled");
});

it("reads times written by hand and refuses anything else", () => {
  expect(parseTimings("13:00 - 24:00; 09:00-10:30")).toEqual([
    ["09:00", "10:30"],
    ["13:00", "24:00"],
  ]);
  expect(parseTimings("9-10")).toBeNull();
});

describe("closureEnd", () => {
  const zone = { timeZone: "Europe/Istanbul", weekStartsOn: 1 };
  // Wednesday 13 January 2027, 23:30 in Istanbul.
  const now = new Date("2027-01-13T20:30:00Z");
  it.each([
    ["day", "2027-01-13T21:00:00.000Z"],
    ["tomorrow", "2027-01-14T21:00:00.000Z"],
    ["week", "2027-01-17T21:00:00.000Z"],
    ["month", "2027-01-31T21:00:00.000Z"],
  ] as const)("opens again after the %s", (choice, end) => {
    expect(closureEnd(choice, now, zone)).toBe(end);
  });
  it("counts the last day in full, also across a clock change", () => {
    const berlin = { timeZone: "Europe/Berlin", weekStartsOn: 0 };
    expect(closureEnd("date", now, berlin, "2027-03-28")).toBe("2027-03-28T22:00:00.000Z");
    expect(closureEnd("week", now, berlin)).toBe("2027-01-16T23:00:00.000Z");
    expect(closureEnd("date", now, zone)).toBeNull();
  });
});
