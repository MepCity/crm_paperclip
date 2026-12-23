import { describe, expect, it } from "vitest";
import {
  type CustomFiscalYear,
  FISCAL_FORMATS,
  type FiscalYearSettings,
  fiscalIndex,
  fiscalSpan,
  fiscalSpanOf,
  fiscalWeekStart,
  fiscalYear,
  fiscalYearNumber,
  periodsPerYear,
  quarterOfPeriod,
  shiftFiscalSpan,
} from "./fiscal-year";
import { addDays } from "./zone";

const april: FiscalYearSettings = { kind: "standard", startMonth: 4, yearName: "start" };
const custom: CustomFiscalYear = {
  kind: "custom",
  format: "4-4-5",
  startMonth: 1,
  startDay: 1,
  anchorYear: 2026,
  yearName: "start",
  periodNumbers: "year",
  surplusWeeks: [],
};
const range = ({ from, to }: { from: string; to: string }) => [from, to];

describe("standard fiscal year", () => {
  it("follows calendar months from the start month", () => {
    expect(range(fiscalYear(april, 2026))).toEqual(["2026-04-01", "2027-03-31"]);
    expect(range(fiscalSpanOf(april, "quarter", "2027-02-10"))).toEqual([
      "2027-01-01",
      "2027-03-31",
    ]);
    expect(fiscalSpanOf(april, "quarter", "2027-02-10")).toMatchObject({ year: 2026, number: 4 });
    // The leap day belongs to the period of February.
    expect(range(fiscalSpanOf(april, "period", "2028-02-29"))).toEqual([
      "2028-02-01",
      "2028-02-29",
    ]);
  });
  it("is named after the year it starts or ends in", () => {
    expect(fiscalYearNumber(april, 2026)).toBe(2026);
    expect(fiscalYearNumber({ ...april, yearName: "end" }, 2026)).toBe(2027);
    expect(fiscalYearNumber({ ...april, startMonth: 1, yearName: "end" }, 2026)).toBe(2026);
  });
});

describe("custom fiscal year", () => {
  it("gives every format 364 days in quarters of its periods", () => {
    for (const format of FISCAL_FORMATS) {
      const settings = { ...custom, format };
      const year = fiscalYear(settings, 2026);
      expect(range(year), format).toEqual(["2026-01-01", "2026-12-30"]);
      expect(periodsPerYear(settings), format).toBe(format.length === 5 ? 12 : 13);
      const periods = year.quarters.flatMap((quarter) => quarter.periods);
      let next = year.from;
      for (const period of periods) {
        expect(period.from, format).toBe(next);
        next = addDays(period.to, 1);
      }
      expect(next, format).toBe(fiscalYear(settings, 2027).from);
    }
  });
  it("places the longer period where the format says", () => {
    const starts = (format: CustomFiscalYear["format"]) =>
      fiscalYear({ ...custom, format }, 2026).quarters[0]?.periods.map((period) => period.from);
    expect(starts("4-4-5")).toEqual(["2026-01-01", "2026-01-29", "2026-02-26"]);
    expect(starts("4-5-4")).toEqual(["2026-01-01", "2026-01-29", "2026-03-05"]);
    expect(starts("5-4-4")).toEqual(["2026-01-01", "2026-02-05", "2026-03-05"]);
    expect(starts("4-3-3-3")).toHaveLength(4);
  });
  it("moves the later years by a surplus week and keeps the earlier ones", () => {
    const longer = { ...custom, surplusWeeks: [{ year: 2027, period: 12 }] };
    expect(range(fiscalYear(longer, 2026))).toEqual(range(fiscalYear(custom, 2026)));
    expect(range(fiscalYear(longer, 2027))).toEqual(["2026-12-31", "2028-01-05"]);
    expect(fiscalYear(longer, 2028).from).toBe("2028-01-06");
    expect(fiscalYear(longer, 2025).from).toBe(fiscalYear(custom, 2025).from);
  });
  it("finds the span of every day, also far from the anchor", () => {
    for (const settings of [
      custom,
      april,
      { ...custom, surplusWeeks: [{ year: 2030, period: 3 }] },
    ])
      for (let day = "1995-01-01"; day < "2060-01-01"; day = addDays(day, 97))
        for (const unit of ["period", "quarter", "year"] as const) {
          const span = fiscalSpanOf(settings, unit, day);
          expect(span.from <= day && day <= span.to, `${unit} ${day}`).toBe(true);
          expect(fiscalSpan(settings, unit, span.year, span.number)).toEqual(span);
        }
  });
});

it("steps across years and counts the steps", () => {
  const last = fiscalSpan(custom, "period", 2026, 12);
  expect(shiftFiscalSpan(custom, last, 1)).toMatchObject({ year: 2027, number: 1 });
  expect(shiftFiscalSpan(custom, last, -12)).toMatchObject({ year: 2025, number: 12 });
  expect(fiscalIndex(custom, shiftFiscalSpan(custom, last, 30)) - fiscalIndex(custom, last)).toBe(
    30,
  );
  expect(quarterOfPeriod({ ...custom, format: "3-3-4-3" }, 10)).toEqual({ quarter: 3, number: 4 });
});

it("starts weeks with the year of a custom calendar and on Mondays otherwise", () => {
  // 1 April 2026 is a Wednesday.
  expect(fiscalWeekStart(april, "2026-04-01")).toBe("2026-03-30");
  const wednesday = { ...custom, startMonth: 4 };
  expect(fiscalWeekStart(wednesday, "2026-04-07")).toBe("2026-04-01");
  expect(fiscalWeekStart(wednesday, "2026-04-08")).toBe("2026-04-08");
  expect(fiscalWeekStart(wednesday, "2026-03-31")).toBe("2026-03-25");
});
