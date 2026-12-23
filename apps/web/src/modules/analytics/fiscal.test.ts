import type { DashboardComponent } from "@crm/core/dashboards";
import type { FiscalYearSettings } from "@crm/core/format";
import { describe, expect, it } from "vitest";
import { storedDay } from "./comparisons";
import { componentRecords } from "./compute";
import type { ComponentResult } from "./port";
import { base, byStage, setup } from "./test-setup";

const april: FiscalYearSettings = { kind: "standard", startMonth: 4, yearName: "start" };
/** 52 weeks after 2 April 2025 the next year begins on 1 April 2026, a Wednesday. */
const weeks: FiscalYearSettings = {
  kind: "custom",
  format: "4-4-5",
  startMonth: 4,
  startDay: 2,
  anchorYear: 2025,
  yearName: "start",
  periodNumbers: "year",
  surplusWeeks: [],
};
const count = { function: "count" } as const;
const row = { ...base, title: "Row", dateField: "Created_Time" };
/** Half past midnight on 1 April in Istanbul, still March in UTC. */
const now = new Date("2026-03-31T21:30:00Z");

const kinds: Partial<DashboardComponent>[] = [
  { type: "chart", grouping: byStage },
  { type: "kpi" },
  { type: "target", target: 10 },
  { type: "funnel", grouping: byStage },
  { type: "quadrant", grouping: byStage, second: count },
  { type: "zone", grouping: byStage, second: count },
  { type: "cohort", grouping: byStage, breakdown: { field: "Owner", direction: "asc" } },
  {
    type: "cohort",
    grouping: byStage,
    elapsed: { from: "Created_Time", to: "Closing_Date", unit: "day", first: 1, last: 5 },
  },
  { type: "anomaly", grouping: { field: "Created_Time", direction: "asc", unit: "month" } },
  { type: "monitor", rows: [row] },
  {
    type: "comparator",
    comparison: { by: "users", values: ["rep-one", "rep-two"] },
    rows: [row],
  },
  { type: "stage", stages: { field: "Stage", won: [], lost: [], days: 1 } },
] as Partial<DashboardComponent>[];

const sum = (list: readonly (number | null)[]) =>
  list.reduce<number>((total, value) => total + (value ?? 0), 0);
function total(result: ComponentResult): number {
  if (result.state === "ready" || result.state === "cohort") return result.count;
  if (result.state === "monitor") return sum(result.lines[0]?.amounts ?? []);
  if (result.state === "comparator") return sum(result.lines[0]?.cells.map((c) => c.count) ?? []);
  if (result.state === "stage") return result.summary.records;
  throw new Error(JSON.stringify(result));
}

describe.each([
  ["a year from April", april],
  ["a 4-4-5 year", weeks],
])("%s", (_, fiscalYear) => {
  it.each(kinds)("bounds $type at the organization's midnight", async (kind) => {
    const test = setup();
    const created = (at: string) => test.deal(at, { Closing_Date: "2026-04-02" }, at);
    await created("2025-04-01T20:59:00Z"); // the year before in a 4-4-5 year only
    await created("2025-04-01T21:00:00Z");
    await created("2026-03-31T20:59:00Z");
    await created("2026-03-31T21:00:00Z");
    const component = { ...kind, dateField: "Created_Time" };
    const totalOf = async (period: DashboardComponent["period"], extra = {}) =>
      total(await test.run({ ...component, period }, { now, fiscalYear, ...extra }));
    expect(await totalOf("this_year")).toBe(1);
    expect(await totalOf("this_quarter")).toBe(1);
    expect(await totalOf("previous_quarter")).toBe(1);
    // A minute earlier the old year still runs, and the last deal is in the next one.
    const before = { now: new Date("2026-03-31T20:59:30Z") };
    if (kind.type !== "monitor")
      expect(await totalOf("this_year", before)).toBe(
        // A detector begins with a whole month, here with 1 April.
        fiscalYear === april || kind.type === "anomaly" ? 3 : 2,
      );
    expect(await totalOf("this_quarter", before)).toBe(1);
  });

  it("compares fiscal weeks, quarters and years, and calendar years", async () => {
    const test = setup();
    for (const day of ["2025-12-31", "2026-01-01", "2026-03-30", "2026-03-31", "2026-04-01"])
      await test.deal(day, { Closing_Date: day });
    await test.deal("tuesday", { Closing_Date: "2026-04-07" });
    const standard = fiscalYear === april;
    const cases = [
      ["year", ["2025-10-01", "2026-10-01"], [4, 2]],
      ["quarter", ["2026-02-15", "2026-05-15"], [standard ? 3 : 4, 2]],
      ["calendar_year", ["2025-01-01", "2026-01-01"], [1, 5]],
      // Whole weeks from Wednesday in a 4-4-5 year, from Monday otherwise.
      ["fiscal_week", ["2026-03-31", "2026-04-07"], standard ? [3, 1] : [2, 2]],
      ["week", ["2026-03-31", "2026-04-07"], [3, 1]],
    ] as const;
    for (const [unit, values, expected] of cases) {
      const component = {
        type: "comparator",
        comparison: { by: "time", unit, values },
        rows: [{ ...row, dateField: "Closing_Date" }],
      } as const;
      const result = await test.run(component, { fiscalYear });
      if (result.state !== "comparator") throw new Error(JSON.stringify(result));
      expect(
        result.lines[0]?.cells.map((cell) => cell.count),
        unit,
      ).toEqual(expected);
      for (const [index, column] of result.columns.entries()) {
        const listed = await componentRecords(
          test.service,
          { ...base, ...component },
          { component: "c", row: 0, group: column.key },
          { ...test.options, fiscalYear },
        );
        expect(listed?.rowCount).toBe(expected[index]);
      }
    }
  });

  it("groups by the fiscal quarter, also a cohort over durations", async () => {
    const test = setup();
    for (const day of ["2026-03-31", "2026-04-01"]) await test.deal(day, { Closing_Date: day });
    const grouping = { field: "Closing_Date", direction: "asc", unit: "quarter" } as const;
    const elapsed = { from: "Created_Time", to: "Closing_Date", unit: "day", first: 1, last: 5 };
    for (const kind of [{ type: "chart" }, { type: "cohort", elapsed }] as const) {
      const result = await test.run({ ...kind, grouping } as Partial<DashboardComponent>, {
        fiscalYear,
      });
      const keys =
        result.state === "ready"
          ? result.points.map((point) => point.key)
          : result.state === "cohort" && result.rows.map((item) => item.key);
      expect(keys).toEqual([fiscalYear === april ? "2026-01-01" : "2025-12-31", "2026-04-01"]);
    }
  });
});

it("watches fiscal weeks for unusual ones", async () => {
  const test = setup();
  await test.deal("tuesday", { Closing_Date: "2026-04-07" });
  await test.deal("wednesday", { Closing_Date: "2026-04-08" });
  const grouping = { field: "Closing_Date", direction: "asc", unit: "week" } as const;
  const keys = async (fiscalYear: FiscalYearSettings) =>
    (
      await test.ready(
        { type: "anomaly", dateField: "Closing_Date", grouping },
        { now: new Date("2026-04-09T09:00:00Z"), fiscalYear },
      )
    ).points.map((point) => [point.key, point.count]);
  expect(await keys(weeks)).toEqual([
    ["2026-04-01", 1],
    ["2026-04-08", 1],
  ]);
  expect(await keys(april)).toEqual([["2026-04-06", 2]]);
});

it("keeps the chosen fiscal period when the start month changes", () => {
  const july: FiscalYearSettings = { ...april, startMonth: 7 };
  const chosen = storedDay("2026-04-01", "year", april);
  expect(storedDay(chosen, "year", july)).toBe(storedDay("2026-07-01", "year", july));
  expect(storedDay("2026-05-20", "month", april)).toBe("2026-05-01");
});

it("shows a period once when two chosen days fall into it", async () => {
  const test = setup();
  const result = await test.run(
    {
      type: "comparator",
      comparison: { by: "time", unit: "year", values: ["2026-04-01", "2026-05-01"] },
      rows: [row],
    },
    { fiscalYear: april },
  );
  expect(result).toMatchObject({ columns: [{ key: "2026-04-01" }] });
});
