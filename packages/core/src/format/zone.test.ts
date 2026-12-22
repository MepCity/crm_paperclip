import { expect, test } from "vitest";
import {
  addDays,
  isValidTimeZone,
  startOfZonedDay,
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
