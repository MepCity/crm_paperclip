import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatNumericDate,
  formatNumericDateTime,
  formatRecordAuditDateTime,
  formatRelativeTime,
  formatTime,
} from "./index";

// 22:30 in UTC is already the next day in Istanbul and still the same day in Los Angeles.
const INSTANT = "2026-03-01T22:30:00Z";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A fixed "now", because `formatRelativeTime` takes it as an argument instead of reading a clock.
const NOW = new Date("2026-03-01T12:00:00Z");

describe("formatDate", () => {
  it("keeps a calendar day on that day in every time zone", () => {
    const cases = [
      ["en-US", "UTC", "Mar 1, 2026"],
      ["en-US", "Europe/Istanbul", "Mar 1, 2026"],
      ["en-US", "America/Los_Angeles", "Mar 1, 2026"],
      ["tr-TR", "UTC", "1 Mar 2026"],
      ["tr-TR", "Europe/Istanbul", "1 Mar 2026"],
      ["tr-TR", "America/Los_Angeles", "1 Mar 2026"],
    ] as const;

    for (const [locale, timeZone, expected] of cases) {
      expect(formatDate("2026-03-01", { locale, timeZone })).toBe(expected);
    }
  });

  it("moves an instant to the day it falls on in the given time zone", () => {
    const cases = [
      ["en-US", "UTC", "Mar 1, 2026"],
      ["en-US", "Europe/Istanbul", "Mar 2, 2026"],
      ["en-US", "America/Los_Angeles", "Mar 1, 2026"],
      ["tr-TR", "UTC", "1 Mar 2026"],
      ["tr-TR", "Europe/Istanbul", "2 Mar 2026"],
      ["tr-TR", "America/Los_Angeles", "1 Mar 2026"],
    ] as const;

    for (const [locale, timeZone, expected] of cases) {
      expect(formatDate(INSTANT, { locale, timeZone })).toBe(expected);
      expect(formatDate(new Date(INSTANT), { locale, timeZone })).toBe(expected);
    }
  });

  it("returns an empty string for a missing value", () => {
    for (const locale of ["en-US", "tr-TR"]) {
      expect(formatDate(null, { locale, timeZone: "UTC" })).toBe("");
      expect(formatDate(undefined, { locale, timeZone: "UTC" })).toBe("");
    }
  });

  it("shows a stored value that is not a date as it is", () => {
    const values = [
      "not a date",
      "",
      // Impossible calendar days: `Date.UTC` would roll them over into the next month.
      "2026-02-30",
      "2026-13-01",
      // A timestamp without a zone would be read in the environment's own time zone.
      "2026-03-01T22:30:00",
      new Date("nope"),
    ];

    for (const locale of ["en-US", "tr-TR"]) {
      for (const value of values) {
        expect(formatDate(value, { locale, timeZone: "UTC" })).toBe(
          typeof value === "string" ? value : "",
        );
      }
    }
  });
});

describe("formatRecordAuditDateTime", () => {
  it("renders weekday, date and 12-hour time in the given time zone", () => {
    const cases = [
      ["en-US", "UTC", "Sun, 01 Mar 2026 10:30 PM"],
      ["en-US", "Europe/Istanbul", "Mon, 02 Mar 2026 01:30 AM"],
    ] as const;

    for (const [locale, timeZone, expected] of cases) {
      expect(formatRecordAuditDateTime(INSTANT, { locale, timeZone })).toBe(expected);
    }
  });
});

describe("formatDateTime", () => {
  it("renders the instant in the given time zone", () => {
    const cases = [
      ["en-US", "UTC", "Mar 1, 2026, 10:30 PM"],
      ["en-US", "Europe/Istanbul", "Mar 2, 2026, 1:30 AM"],
      ["en-US", "America/Los_Angeles", "Mar 1, 2026, 2:30 PM"],
      ["tr-TR", "UTC", "1 Mar 2026 22:30"],
      ["tr-TR", "Europe/Istanbul", "2 Mar 2026 01:30"],
      ["tr-TR", "America/Los_Angeles", "1 Mar 2026 14:30"],
    ] as const;

    for (const [locale, timeZone, expected] of cases) {
      expect(formatDateTime(INSTANT, { locale, timeZone })).toBe(expected);
      expect(formatDateTime(new Date(INSTANT), { locale, timeZone })).toBe(expected);
    }
  });

  it("reads a date without a time as midnight UTC", () => {
    expect(formatDateTime("2026-03-01", { locale: "en-US", timeZone: "Europe/Istanbul" })).toBe(
      "Mar 1, 2026, 3:00 AM",
    );
    expect(formatDateTime("2026-03-01", { locale: "tr-TR", timeZone: "Europe/Istanbul" })).toBe(
      "1 Mar 2026 03:00",
    );
  });

  it("follows the daylight saving change in America/Los_Angeles", () => {
    // On 8 March 2026 the clocks jump from 01:59 to 03:00, so the offset goes from -8 to -7.
    const cases = [
      ["en-US", "2026-03-08T09:30:00Z", "Mar 8, 2026, 1:30 AM"],
      ["en-US", "2026-03-08T10:30:00Z", "Mar 8, 2026, 3:30 AM"],
      ["tr-TR", "2026-03-08T09:30:00Z", "8 Mar 2026 01:30"],
      ["tr-TR", "2026-03-08T10:30:00Z", "8 Mar 2026 03:30"],
    ] as const;

    for (const [locale, value, expected] of cases) {
      expect(formatDateTime(value, { locale, timeZone: "America/Los_Angeles" })).toBe(expected);
    }
  });

  it("returns an empty string for a missing value", () => {
    for (const locale of ["en-US", "tr-TR"]) {
      expect(formatDateTime(null, { locale, timeZone: "UTC" })).toBe("");
      expect(formatDateTime(undefined, { locale, timeZone: "UTC" })).toBe("");
    }
  });

  it("shows a stored value that is not a date as it is", () => {
    for (const locale of ["en-US", "tr-TR"]) {
      for (const value of ["not a date", "2026-03-01 22:30:00", "03/01/2026", new Date("nope")]) {
        expect(formatDateTime(value, { locale, timeZone: "UTC" })).toBe(
          typeof value === "string" ? value : "",
        );
      }
    }
  });
});

describe("formatTime", () => {
  it("renders the time of day in the given time zone", () => {
    const cases = [
      ["en-US", "UTC", "10:30 PM"],
      ["en-US", "Europe/Istanbul", "1:30 AM"],
      ["en-US", "America/Los_Angeles", "2:30 PM"],
      ["tr-TR", "UTC", "22:30"],
      ["tr-TR", "Europe/Istanbul", "01:30"],
      ["tr-TR", "America/Los_Angeles", "14:30"],
    ] as const;

    for (const [locale, timeZone, expected] of cases) {
      expect(formatTime(INSTANT, { locale, timeZone })).toBe(expected);
      expect(formatTime(new Date(INSTANT), { locale, timeZone })).toBe(expected);
    }
  });

  it("returns an empty string for a missing value", () => {
    for (const locale of ["en-US", "tr-TR"]) {
      expect(formatTime(null, { locale, timeZone: "UTC" })).toBe("");
      expect(formatTime(undefined, { locale, timeZone: "UTC" })).toBe("");
    }
  });

  it("shows a stored value that is not a date as it is", () => {
    for (const locale of ["en-US", "tr-TR"]) {
      for (const value of ["not a date", "2026-03-01T22:30:00", new Date("nope")]) {
        expect(formatTime(value, { locale, timeZone: "UTC" })).toBe(
          typeof value === "string" ? value : "",
        );
      }
    }
  });
});

describe("formatRelativeTime", () => {
  it("names the distance in the largest whole unit", () => {
    const cases = [
      [-30 * SECOND, "30 seconds ago", "30 saniye önce"],
      [30 * SECOND, "in 30 seconds", "30 saniye sonra"],
      [-MINUTE, "1 minute ago", "1 dakika önce"],
      [5 * MINUTE, "in 5 minutes", "5 dakika sonra"],
      [-(59 * MINUTE + 59 * SECOND), "59 minutes ago", "59 dakika önce"],
      [-HOUR, "1 hour ago", "1 saat önce"],
      [3 * HOUR, "in 3 hours", "3 saat sonra"],
      [-(23 * HOUR + 59 * MINUTE), "23 hours ago", "23 saat önce"],
      [-DAY, "yesterday", "dün"],
      [DAY, "tomorrow", "yarın"],
      [-2 * DAY, "2 days ago", "evvelsi gün"],
      [2 * DAY, "in 2 days", "öbür gün"],
      [-29 * DAY, "29 days ago", "29 gün önce"],
      [-31 * DAY, "last month", "geçen ay"],
      [31 * DAY, "next month", "gelecek ay"],
      [-155 * DAY, "5 months ago", "5 ay önce"],
      [-335 * DAY, "11 months ago", "11 ay önce"],
      [-366 * DAY, "last year", "geçen yıl"],
      [366 * DAY, "next year", "gelecek yıl"],
      [-731 * DAY, "2 years ago", "2 yıl önce"],
      [731 * DAY, "in 2 years", "2 yıl sonra"],
    ] as const;

    for (const [difference, enUs, trTr] of cases) {
      const value = new Date(NOW.getTime() + difference);
      expect(formatRelativeTime(value, NOW, { locale: "en-US", timeZone: "UTC" })).toBe(enUs);
      expect(formatRelativeTime(value, NOW, { locale: "tr-TR", timeZone: "UTC" })).toBe(trTr);
    }
  });

  it("calls a difference under a second now", () => {
    const cases = [
      ["en-US", "now"],
      ["tr-TR", "şimdi"],
    ] as const;

    for (const [locale, expected] of cases) {
      expect(formatRelativeTime(NOW, NOW, { locale, timeZone: "UTC" })).toBe(expected);
      expect(
        formatRelativeTime(new Date(NOW.getTime() - 500), NOW, { locale, timeZone: "UTC" }),
      ).toBe(expected);
    }
  });

  it("measures from the `now` argument and takes a timestamp string", () => {
    expect(
      formatRelativeTime("2026-03-01T11:00:00Z", NOW, { locale: "en-US", timeZone: "UTC" }),
    ).toBe("1 hour ago");
    expect(
      formatRelativeTime("2026-03-01T13:00:00Z", NOW, { locale: "tr-TR", timeZone: "UTC" }),
    ).toBe("1 saat sonra");
  });

  it("gives the same answer in every time zone", () => {
    const value = new Date(NOW.getTime() - 3 * DAY);

    for (const timeZone of ["UTC", "Europe/Istanbul", "America/Los_Angeles"]) {
      expect(formatRelativeTime(value, NOW, { locale: "en-US", timeZone })).toBe("3 days ago");
      expect(formatRelativeTime(value, NOW, { locale: "tr-TR", timeZone })).toBe("3 gün önce");
    }
  });

  it("shows a value that is not a date as it is and rejects such a `now`", () => {
    const options = { locale: "en-US", timeZone: "UTC" };
    expect(formatRelativeTime("not a date", NOW, options)).toBe("not a date");
    expect(() => formatRelativeTime(NOW, new Date("nope"), options)).toThrow(RangeError);
    expect(formatRelativeTime("2026-03-01T11:00:00", NOW, options)).toBe("2026-03-01T11:00:00");
  });
});

describe("formatNumericDate / formatNumericDateTime", () => {
  const utc = { locale: "en-US", timeZone: "UTC" };
  const istanbul = { locale: "en-US", timeZone: "Europe/Istanbul" };
  const losAngeles = { locale: "en-US", timeZone: "America/Los_Angeles" };

  it("zero-pads day and month", () => {
    expect(formatNumericDate("2026-03-01", utc)).toBe("01.03.2026");
  });

  it("keeps a calendar day on that day in every time zone", () => {
    for (const options of [utc, istanbul, losAngeles]) {
      expect(formatNumericDate("2026-03-01", options)).toBe("01.03.2026");
    }
  });

  it("converts an instant into the time zone", () => {
    expect(formatNumericDate(INSTANT, utc)).toBe("01.03.2026");
    expect(formatNumericDate(INSTANT, istanbul)).toBe("02.03.2026");
    expect(formatNumericDateTime(INSTANT, utc)).toBe("01.03.2026 10:30 PM");
    expect(formatNumericDateTime(INSTANT, istanbul)).toBe("02.03.2026 1:30 AM");
  });

  it("writes midnight and noon in 12-hour form", () => {
    expect(formatNumericDateTime("2026-03-01T00:00:00Z", utc)).toBe("01.03.2026 12:00 AM");
    expect(formatNumericDateTime("2026-03-01T12:30:00Z", utc)).toBe("01.03.2026 12:30 PM");
  });

  it("returns an empty string for null and undefined", () => {
    expect(formatNumericDate(null, utc)).toBe("");
    expect(formatNumericDate(undefined, utc)).toBe("");
    expect(formatNumericDateTime(null, utc)).toBe("");
    expect(formatNumericDateTime(undefined, utc)).toBe("");
  });
});

it("localizes Turkish day periods while preserving explicit clock and date settings", () => {
  const options = { locale: "en-US", timeZone: "UTC", language: "tr" };
  const instant = "2026-03-15T15:30:00Z";
  expect(formatNumericDateTime(instant, options)).toContain("ÖS");
  expect(formatNumericDateTime("2026-03-15T03:30:00Z", options)).toContain("ÖÖ");
  expect(formatNumericDateTime(instant, { ...options, clock: 24 })).toBe("15.03.2026 15:30");
  expect(formatNumericDateTime(instant, { ...options, clock: 12 })).toBe("15.03.2026 3:30 ÖS");
});

describe("month names follow the interface language", () => {
  const turkishOrg = { locale: "tr-TR", timeZone: "UTC" };
  it("keeps Turkish month names out of an English interface", () => {
    expect(formatDate("2026-12-22", { ...turkishOrg, language: "en" })).toBe("Dec 22, 2026");
    expect(formatDateTime("2026-12-22T10:00:00Z", { ...turkishOrg, language: "en" })).not.toMatch(
      /Ara/,
    );
  });
  it("uses Turkish month names in a Turkish interface for an English organization", () => {
    expect(formatDate("2026-12-22", { locale: "en-US", timeZone: "UTC", language: "tr" })).toMatch(
      /Ara/,
    );
    expect(formatDate("2026-12-22", { ...turkishOrg, language: "tr" })).toBe("22 Ara 2026");
  });
});
