import { describe, expect, it } from "vitest";
import {
  type BackupScheduleInput,
  nextBackupAfter,
  validateBackupSchedule,
} from "./backup-schedule";

const zone = "Europe/Istanbul";
const plan = (value: Partial<BackupScheduleInput>): BackupScheduleInput => ({
  frequency: "weekly",
  weekday: null,
  monthDay: null,
  monthWeek: null,
  ...value,
});
const next = (value: Partial<BackupScheduleInput>, after: string, previous?: string) =>
  nextBackupAfter(plan(value), new Date(after), zone, previous ? new Date(previous) : undefined)
    .toISOString()
    .slice(0, 16);

describe("next backup", () => {
  // 23 December 2026 is a Wednesday; 02:00 in Istanbul is 23:00 UTC of the day before.
  it("runs every week on the chosen day", () => {
    expect(next({ weekday: 3 }, "2026-12-22T22:00:00Z")).toBe("2026-12-22T23:00");
    expect(next({ weekday: 3 }, "2026-12-22T23:00:00Z")).toBe("2026-12-29T23:00");
  });

  it("runs every second week, counted from the last run", () => {
    const biweekly = { frequency: "biweekly", weekday: 3 } as const;
    expect(next(biweekly, "2026-12-23T10:00:00Z")).toBe("2026-12-29T23:00");
    expect(next(biweekly, "2026-12-29T23:01:00Z", "2026-12-29T23:00:00Z")).toBe("2027-01-12T23:00");
    // The server was off for a month: the rhythm stays and no missed run is made up for.
    expect(next(biweekly, "2027-01-28T10:00:00Z", "2026-12-29T23:00:00Z")).toBe("2027-02-09T23:00");
  });

  it("runs on a date, or on the last day of a shorter month", () => {
    const date = { frequency: "monthly_date", monthDay: 31 } as const;
    expect(next(date, "2027-02-01T00:00:00Z")).toBe("2027-02-27T23:00");
    expect(next(date, "2027-02-28T00:00:00Z")).toBe("2027-03-30T23:00");
  });

  it("runs on the second or the last Friday of a month", () => {
    const friday = { frequency: "monthly_weekday", weekday: 5 } as const;
    expect(next({ ...friday, monthWeek: 2 }, "2026-12-23T00:00:00Z")).toBe("2027-01-07T23:00");
    expect(next({ ...friday, monthWeek: 5 }, "2026-12-26T00:00:00Z")).toBe("2027-01-28T23:00");
  });
});

it("asks for what the frequency needs and drops the rest", () => {
  expect(
    validateBackupSchedule({ frequency: "monthly_date", monthDay: 5, weekday: 2, monthWeek: 1 }),
  ).toEqual({ frequency: "monthly_date", monthDay: 5, weekday: null, monthWeek: null });
  for (const wrong of [
    { frequency: "daily" as never },
    { frequency: "weekly" as const, weekday: 7 },
    { frequency: "monthly_date" as const, monthDay: 0 },
    { frequency: "monthly_weekday" as const, weekday: 1, monthWeek: 6 },
  ])
    expect(() => validateBackupSchedule(plan(wrong))).toThrow();
});
