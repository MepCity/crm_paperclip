import { expect, it } from "vitest";
import { dashboardPeriodDays, monthsOf } from "./period";
import type { DashboardPeriod } from "./types";

const text = (period: DashboardPeriod, today: string) => {
  const { current, previous } = dashboardPeriodDays(period, today);
  return [current, previous].map(({ from, to }) => `${from}..${to}`);
};

it("knows the days of every period and of the one before it", () => {
  // A Sunday: weeks start on Monday.
  const today = "2026-03-01";
  const expected: [DashboardPeriod, string, string][] = [
    ["today", "2026-03-01..2026-03-01", "2026-02-28..2026-02-28"],
    ["yesterday", "2026-02-28..2026-02-28", "2026-02-27..2026-02-27"],
    ["this_week", "2026-02-23..2026-03-01", "2026-02-16..2026-02-22"],
    ["previous_week", "2026-02-16..2026-02-22", "2026-02-09..2026-02-15"],
    ["this_month", "2026-03-01..2026-03-31", "2026-02-01..2026-02-28"],
    ["previous_month", "2026-02-01..2026-02-28", "2026-01-01..2026-01-31"],
    ["last_2_months", "2026-02-01..2026-03-31", "2025-12-01..2026-01-31"],
    ["last_3_months", "2026-01-01..2026-03-31", "2025-10-01..2025-12-31"],
    ["last_4_months", "2025-12-01..2026-03-31", "2025-08-01..2025-11-30"],
    ["last_5_months", "2025-11-01..2026-03-31", "2025-06-01..2025-10-31"],
    ["last_6_months", "2025-10-01..2026-03-31", "2025-04-01..2025-09-30"],
    ["last_12_months", "2025-04-01..2026-03-31", "2024-04-01..2025-03-31"],
    ["this_quarter", "2026-01-01..2026-03-31", "2025-10-01..2025-12-31"],
    ["previous_quarter", "2025-10-01..2025-12-31", "2025-07-01..2025-09-30"],
    ["this_year", "2026-01-01..2026-12-31", "2025-01-01..2025-12-31"],
    ["previous_year", "2025-01-01..2025-12-31", "2024-01-01..2024-12-31"],
    ["last_7_days", "2026-02-22..2026-03-01", "2026-02-14..2026-02-21"],
    ["last_30_days", "2026-01-30..2026-03-01", "2025-12-30..2026-01-29"],
    ["last_90_days", "2025-12-01..2026-03-01", "2025-09-01..2025-11-30"],
    [{ from: "2026-01-10", to: "2026-01-11" }, "2026-01-10..2026-01-11", "2026-01-08..2026-01-09"],
  ];
  for (const [period, ...days] of expected)
    expect([period, ...text(period, today)]).toEqual([period, ...days]);
});

it("takes the current month into the last ones, also where a month or a year turns", () => {
  const now = (period: DashboardPeriod, today: string) => text(period, today)[0];
  expect(now("last_3_months", "2025-12-31")).toBe("2025-10-01..2025-12-31");
  expect(now("last_3_months", "2026-01-01")).toBe("2025-11-01..2026-01-31");
  expect(now("last_3_months", "2026-01-31")).toBe("2025-11-01..2026-01-31");
  expect(now("last_3_months", "2026-02-01")).toBe("2025-12-01..2026-02-28");
  expect(now("last_12_months", "2026-12-31")).toBe("2026-01-01..2026-12-31");
  expect(now("last_12_months", "2027-01-01")).toBe("2026-02-01..2027-01-31");
  expect(now("last_30_days", "2026-12-24")).toBe("2026-11-24..2026-12-24");
  expect(now("last_30_days", "2026-01-01")).toBe("2025-12-02..2026-01-01");
  expect(now("last_365_days", "2028-12-31")).toBe("2028-01-01..2028-12-31");
});

it("handles leap years and lists the months a range touches", () => {
  expect(text("previous_month", "2028-03-31")).toEqual([
    "2028-02-01..2028-02-29",
    "2028-01-01..2028-01-31",
  ]);
  expect(monthsOf({ from: "2025-12-15", to: "2026-02-01" })).toEqual([
    "2025-12-01",
    "2026-01-01",
    "2026-02-01",
  ]);
});

it("takes quarters and years from the fiscal year, months from the calendar", () => {
  const fiscal = { kind: "standard", startMonth: 2, yearName: "start" } as const;
  const days = (period: DashboardPeriod) => {
    const { current, previous } = dashboardPeriodDays(period, "2026-03-01", fiscal);
    return [current, previous].map(({ from, to }) => `${from}..${to}`);
  };
  expect(days("this_quarter")).toEqual(["2026-02-01..2026-04-30", "2025-11-01..2026-01-31"]);
  expect(days("previous_year")).toEqual(["2025-02-01..2026-01-31", "2024-02-01..2025-01-31"]);
  expect(days("this_month")[0]).toBe("2026-03-01..2026-03-31");
});
