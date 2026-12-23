import { expect, test } from "vitest";
import {
  addDays,
  isValidTimeZone,
  startOfZonedDay,
  wallClockAsUtc,
  zonedDateTime,
  zonedDateTimeToInstant,
  zoneOffsetLabel,
} from "./index";

const IST = "Europe/Istanbul";
const NY = "America/New_York";
const iso = (date: string, time: string, zone: string) =>
  zonedDateTimeToInstant(date, time, zone)?.toISOString();

test("a night in Istanbul belongs to the next UTC day", () => {
  expect(iso("2026-12-24", "01:00", IST)).toBe("2026-12-23T22:00:00.000Z");
  expect(zonedDateTime(new Date("2026-12-23T22:00:00Z"), IST)).toEqual({
    date: "2026-12-24",
    time: "01:00",
  });
});

test("the clock reading is right on both sides of every change of the clocks", () => {
  const reference = (at: number, timeZone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(at);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}.000Z`;
  };
  // Istanbul stayed on summer time in 2016; Monrovia moved by 44 min 30 s in 1972; Lord Howe by 30.
  for (const [zone, change] of [
    [NY, "2026-03-08T07:00:00Z"],
    [NY, "2026-11-01T06:00:00Z"],
    [IST, "2016-03-27T01:00:00Z"],
    [IST, "2016-10-30T01:00:00Z"],
    ["Africa/Monrovia", "1972-01-07T00:44:30Z"],
    ["Australia/Lord_Howe", "2026-04-04T15:00:00Z"],
    ["Asia/Kolkata", "1969-12-31T18:30:00Z"],
  ] as const)
    for (const minutes of [-1440, -361, -31, -0.05, 0, 0.05, 29, 361, 1440]) {
      const at = Date.parse(change) + minutes * 60_000;
      expect(new Date(wallClockAsUtc(at, zone)).toISOString()).toBe(reference(at, zone));
    }
  expect(wallClockAsUtc(Date.parse("2026-06-01T00:00:00.123Z"), IST)).toBe(
    Date.parse("2026-06-01T03:00:00.123Z"),
  );
});

test("New York follows daylight saving time", () => {
  expect(iso("2026-01-15", "09:00", NY)).toBe("2026-01-15T14:00:00.000Z");
  expect(iso("2026-07-15", "09:00", NY)).toBe("2026-07-15T13:00:00.000Z");
  // 8 March 2026: 02:00–03:00 does not exist; 1 November 2026: 01:30 happens twice.
  expect(iso("2026-03-08", "02:30", NY)).toBe("2026-03-08T07:30:00.000Z");
  expect(iso("2026-11-01", "01:30", NY)).toBe("2026-11-01T05:30:00.000Z");
  expect(startOfZonedDay("2026-03-09", NY) - startOfZonedDay("2026-03-08", NY)).toBe(23 * 3.6e6);
  expect(startOfZonedDay("2026-11-02", NY) - startOfZonedDay("2026-11-01", NY)).toBe(25 * 3.6e6);
});

test("a day whose midnight is skipped starts when the clock resumes", () => {
  // Beirut moves from 00:00 to 01:00.
  expect(zonedDateTime(startOfZonedDay("2026-03-29", "Asia/Beirut"), "Asia/Beirut")).toEqual({
    date: "2026-03-29",
    time: "01:00",
  });
});

test("impossible days, times and zones are refused", () => {
  expect(zonedDateTimeToInstant("2026-02-30", "10:00", IST)).toBeNull();
  expect(zonedDateTimeToInstant("2026-02-20", "24:10", IST)).toBeNull();
  expect(zonedDateTimeToInstant("2026-02-20", "", IST)).toBeNull();
  expect(isValidTimeZone("Mars/Base")).toBe(false);
  expect(isValidTimeZone("")).toBe(false);
  expect(isValidTimeZone(IST)).toBe(true);
});

test("labels and day arithmetic", () => {
  expect(zoneOffsetLabel(IST, new Date("2026-12-22T00:00:00Z"))).toBe("GMT +3:00");
  expect(zoneOffsetLabel(NY, new Date("2026-12-22T00:00:00Z"))).toBe("GMT -5:00");
  expect(zoneOffsetLabel("Asia/Kolkata", new Date("2026-12-22T00:00:00Z"))).toBe("GMT +5:30");
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
});
