import { describe, expect, it } from "vitest";
import { type BookingCalendar, DEFAULT_BOOKING_CALENDAR } from "../records/booking";
import { type Occupied, publicBookingSlots } from "./availability";
import { type BookingConfig, defaultBookingConfig } from "./model";

const at = Date.parse;
const config = { ...defaultBookingConfig("meeting"), notice: 0 };
const calendar: BookingCalendar = {
  ...DEFAULT_BOOKING_CALENDAR,
  timeZone: "UTC",
  hours: { ...DEFAULT_BOOKING_CALENDAR.hours, workStart: "09:00", workEnd: "12:00" },
};
const start = at("2027-01-13T09:00:00Z");
const end = at("2027-01-13T12:00:00Z");
const halfHour = 30 * 60_000;
const formId = "form";

function times(extra: Partial<BookingConfig>, busy: Occupied[] = [], existing = busy) {
  return publicBookingSlots({
    config: { ...config, ...extra },
    calendar,
    duration: 30,
    range: { start, end },
    now: start - halfHour,
    busy,
    existing,
    formId,
  });
}

describe("public booking availability", () => {
  it.each([
    ["2027-03-14", "2027-03-14T05:00:00Z", "2027-03-14T08:00:00Z", 6],
    ["2027-11-07", "2027-11-07T04:00:00Z", "2027-11-07T09:00:00Z", 10],
  ])("keeps real duration across the clock change on %s", (_day, from, to, count) => {
    const range = { start: at(from), end: at(to) };
    const found = publicBookingSlots({
      config,
      duration: 30,
      calendar: {
        ...calendar,
        timeZone: "America/New_York",
        hours: { ...calendar.hours, workDays: [0], workStart: "00:00", workEnd: "04:00" },
      },
      formId,
      busy: [],
      existing: [],
      range,
      now: range.start,
    });
    expect(found).toHaveLength(count);
    expect(found).toEqual(
      Array.from({ length: count }, (_, index) => range.start + index * halfHour),
    );
  });

  it("applies notice in real minutes and stays inside working hours", () => {
    expect(times({ notice: 45 })).toEqual([1, 2, 3, 4, 5].map((index) => start + index * halfHour));
    expect(times({ notice: 181 })).toEqual([]);
  });

  it("applies buffers on both sides of existing and proposed bookings", () => {
    const occupied = [
      { start: start + 2 * halfHour, end: start + 3 * halfHour, before: 10, after: 10 },
    ];
    expect(times({ before: 15, after: 15 }, occupied)).toEqual(
      [0, 4, 5].map((index) => start + index * halfHour),
    );
  });

  it("honours capacity at the identical start and blocks partially overlapping reservations", () => {
    const occupied = [{ formId, start, end: start + halfHour }];
    expect(times({}, occupied)).not.toContain(start);
    expect(times({ perSlot: 2, step: 15 }, occupied)).toContain(start);
    expect(times({ perSlot: 2, step: 15 }, occupied)).not.toContain(start + halfHour / 2);
    expect(times({ perSlot: 2 }, [...occupied, ...occupied])).not.toContain(start);
  });

  it("enforces daily and weekly limits by the organization calendar", () => {
    const earlier = [{ start: start - 30 * 60 * 60_000, end: start - 29 * 60 * 60_000 }];
    expect(times({ perWeek: 1 }, [], earlier)).toEqual([]);
    expect(times({ perDay: 1 }, [], earlier)).toHaveLength(6);
    expect(times({ perDay: 1 }, [], [{ start, end }])).toEqual([]);
  });

  it("caps appointments across the form while preserving single occupancy per member", () => {
    const range = { start, end };
    const args = {
      config: { ...config, perSlot: 2 },
      duration: 30,
      formId,
      busy: [],
      existing: [],
      range,
      now: start,
      calendar,
      service: {},
    };
    expect(publicBookingSlots({ ...args, appointmentStarts: [start, start] })).not.toContain(start);
    expect(publicBookingSlots({ ...args, appointmentStarts: [start] })).toContain(start);
    expect(
      publicBookingSlots({ ...args, busy: [{ formId, start, end: start + halfHour }] }),
    ).not.toContain(start);
  });

  it("uses service rules and holidays alongside the host's working hours", () => {
    const range = { start, end };
    const args = {
      config,
      duration: 30,
      formId,
      busy: [],
      existing: [],
      range,
      now: start,
      calendar,
      service: { Available_Timings: "Custom Time", Custom_Timings: "10:00-11:00" },
    };
    expect(publicBookingSlots(args)).toEqual([start + 2 * halfHour, start + 3 * halfHour]);
    expect(
      publicBookingSlots({ ...args, calendar: { ...calendar, holidays: ["2027-01-13"] } }),
    ).toEqual([]);
  });
});
