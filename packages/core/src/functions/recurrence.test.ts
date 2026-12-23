import { describe, expect, it } from "vitest";
import { nextOccurrence, type Repeat, type Rhythm } from "./recurrence";

const IST = "Europe/Istanbul";
const BERLIN = "Europe/Berlin";
const times = (
  repeat: Repeat,
  [startDate, startTime]: [string, string],
  count: number,
  { zone = IST, after = "2000-01-01T00:00:00Z", end = { kind: "never" } as Rhythm["end"] } = {},
) => {
  const found: string[] = [];
  let from = new Date(after);
  for (let index = 0; index < count; index++) {
    const next = nextOccurrence({ startDate, startTime, repeat, end }, from, zone);
    if (!next) break;
    found.push(next.toISOString().slice(0, 16));
    from = next;
  }
  return found;
};

describe("times of a schedule", () => {
  it("runs once, at the organization's time", () => {
    expect(times({ kind: "once" }, ["2027-01-05", "09:00"], 3)).toEqual(["2027-01-05T06:00"]);
    expect(
      times({ kind: "once" }, ["2027-01-05", "09:00"], 1, { after: "2027-01-05T06:00:00Z" }),
    ).toEqual([]);
  });

  it("keeps the time of day over clock changes, while hours are real hours", () => {
    // Berlin moves from +1 to +2 on 28 March 2027 at 02:00.
    expect(times({ kind: "daily" }, ["2027-03-27", "09:00"], 3, { zone: BERLIN })).toEqual([
      "2027-03-27T08:00",
      "2027-03-28T07:00",
      "2027-03-29T07:00",
    ]);
    expect(
      times({ kind: "hourly", every: 6 }, ["2027-03-27", "20:00"], 3, { zone: BERLIN }),
    ).toEqual(["2027-03-27T19:00", "2027-03-28T01:00", "2027-03-28T07:00"]);
  });

  it("moves a skipped time on by the gap and runs a doubled time once", () => {
    expect(times({ kind: "daily" }, ["2027-03-27", "02:30"], 3, { zone: BERLIN })).toEqual([
      "2027-03-27T01:30",
      "2027-03-28T01:30",
      "2027-03-29T00:30",
    ]);
    // 31 October 2027 has 02:30 twice: 00:30 and 01:30 UTC.
    expect(times({ kind: "daily" }, ["2027-10-30", "02:30"], 3, { zone: BERLIN })).toEqual([
      "2027-10-30T00:30",
      "2027-10-31T00:30",
      "2027-11-01T01:30",
    ]);
  });

  it("uses the last day of short months and returns to the chosen day", () => {
    expect(
      times({ kind: "monthly" }, ["2027-12-31", "10:00"], 5).map((at) => at.slice(0, 10)),
    ).toEqual(["2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
    expect(
      times({ kind: "yearly" }, ["2028-02-29", "10:00"], 5).map((at) => at.slice(0, 10)),
    ).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  it("counts days on the organization's calendar, not in UTC", () => {
    // 00:30 in Istanbul is still the day before in UTC.
    expect(times({ kind: "monthly" }, ["2027-01-31", "00:30"], 2)).toEqual([
      "2027-01-30T21:30",
      "2027-02-27T21:30",
    ]);
  });

  it("repeats weekly on the day of the start", () => {
    expect(
      times({ kind: "weekly" }, ["2026-12-30", "08:00"], 3).map((at) => at.slice(0, 10)),
    ).toEqual(["2026-12-30", "2027-01-06", "2027-01-13"]);
  });

  it("leaves weekends out of every n days", () => {
    // Friday 1 January 2027.
    expect(
      times({ kind: "custom_day", every: 1, skipWeekend: true }, ["2027-01-01", "08:00"], 3).map(
        (at) => at.slice(0, 10),
      ),
    ).toEqual(["2027-01-01", "2027-01-04", "2027-01-05"]);
    expect(
      times({ kind: "custom_day", every: 3, skipWeekend: false }, ["2027-01-01", "08:00"], 3).map(
        (at) => at.slice(0, 10),
      ),
    ).toEqual(["2027-01-01", "2027-01-04", "2027-01-07"]);
    // Every seventh day from a Saturday is always a weekend.
    expect(
      times({ kind: "custom_day", every: 7, skipWeekend: true }, ["2027-01-02", "08:00"], 1),
    ).toEqual([]);
  });

  it("runs on chosen days of every second week, never before the start", () => {
    // Wednesday 6 January; Monday and Sunday of its week and of every second week.
    expect(
      times({ kind: "custom_week", every: 2, days: [0, 1] }, ["2027-01-06", "08:00"], 4).map((at) =>
        at.slice(0, 10),
      ),
    ).toEqual(["2027-01-10", "2027-01-18", "2027-01-24", "2027-02-01"]);
  });

  it("finds the first, fourth and last weekday of months and years", () => {
    const days = (repeat: Repeat, start: string, count: number) =>
      times(repeat, [start, "08:00"], count).map((at) => at.slice(0, 10));
    expect(
      days({ kind: "custom_month", every: 1, ordinal: "first", weekday: 0 }, "2027-01-04", 2),
    ).toEqual(["2027-02-07", "2027-03-07"]);
    expect(
      days({ kind: "custom_month", every: 2, ordinal: "last", weekday: 5 }, "2027-01-04", 3),
    ).toEqual(["2027-01-29", "2027-03-26", "2027-05-28"]);
    expect(
      days({ kind: "custom_year", every: 1, ordinal: "fourth", weekday: 4 }, "2027-11-01", 2),
    ).toEqual(["2027-11-25", "2028-11-23"]);
  });

  it("ends on a day, which still counts", () => {
    expect(
      times({ kind: "daily" }, ["2027-01-01", "23:30"], 9, {
        end: { kind: "on", date: "2027-01-03" },
      }),
    ).toHaveLength(3);
    expect(
      times({ kind: "hourly", every: 12 }, ["2027-01-01", "20:00"], 9, {
        end: { kind: "on", date: "2027-01-02" },
      }),
    ).toEqual(["2027-01-01T17:00", "2027-01-02T05:00", "2027-01-02T17:00"]);
  });

  it("goes on from today when the start is years ago", () => {
    const after = "2036-06-10T12:00:00Z";
    expect(times({ kind: "daily" }, ["2020-01-01", "09:00"], 1, { after })).toEqual([
      "2036-06-11T06:00",
    ]);
    expect(times({ kind: "hourly", every: 1 }, ["2020-01-01", "09:15"], 1, { after })).toEqual([
      "2036-06-10T12:15",
    ]);
    expect(times({ kind: "monthly" }, ["2020-01-31", "09:00"], 1, { after })).toEqual([
      "2036-06-30T06:00",
    ]);
  });
});
