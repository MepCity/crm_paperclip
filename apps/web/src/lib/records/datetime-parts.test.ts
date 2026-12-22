import { describe, expect, it } from "vitest";
import {
  addHours,
  allDayClearedTime,
  dateTimePartsToIso,
  isoToDateTimeParts,
  nextFullHour,
} from "./datetime-parts";

const at = (iso: string) => new Date(iso);

describe("date-time parts", () => {
  it.each([
    ["Europe/Istanbul", "2026-06-01T21:30:00.000Z", { date: "2026-06-02", time: "00:30" }],
    ["America/New_York", "2026-01-02T03:15:00.000Z", { date: "2026-01-01", time: "22:15" }],
    ["America/New_York", "2026-07-02T03:15:00.000Z", { date: "2026-07-01", time: "23:15" }],
  ])("reads and writes the clock of %s, not of the browser", (zone, iso, parts) => {
    expect(isoToDateTimeParts(iso, zone)).toEqual(parts);
    expect(dateTimePartsToIso(parts, zone)).toBe(iso);
  });

  it("keeps an all-day value on its day in every zone", () => {
    for (const zone of ["Europe/Istanbul", "America/New_York"]) {
      const iso = dateTimePartsToIso({ date: "2026-06-01", time: "" }, zone, true);
      expect(iso).toBe("2026-06-01T00:00:00.000Z");
      expect(isoToDateTimeParts(iso, zone, true).date).toBe("2026-06-01");
    }
  });
});

describe("nextFullHour", () => {
  it("steps across the New York clock change", () => {
    // 01:30 EST; the next whole hour is 03:00 EDT, as 02:00 does not exist.
    const next = nextFullHour("America/New_York", at("2026-03-08T06:30:00Z"));
    expect(next.toISOString()).toBe("2026-03-08T07:00:00.000Z");
    expect(isoToDateTimeParts(addHours(next, 1).toISOString(), "America/New_York").time).toBe(
      "04:00",
    );
  });
});

describe("allDayClearedTime", () => {
  it("returns the next whole hour for From and one hour later for To", () => {
    const now = at("2026-06-01T10:20:00Z");
    expect(allDayClearedTime(0, "Europe/Istanbul", now)).toBe("14:00");
    expect(allDayClearedTime(1, "Europe/Istanbul", now)).toBe("15:00");
  });
  it("wraps past midnight", () => {
    const now = at("2026-06-01T20:10:00Z");
    expect(allDayClearedTime(0, "Europe/Istanbul", now)).toBe("00:00");
    expect(allDayClearedTime(1, "Europe/Istanbul", now)).toBe("01:00");
  });
});
