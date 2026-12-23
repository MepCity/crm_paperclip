import type { DashboardComponent } from "@crm/core/dashboards";
import { recordFieldChanges } from "@crm/core/records/field-changes";
import { describe, expect, it } from "vitest";
import { componentRecords } from "./compute";
import type { ComponentResult } from "./port";
import { elapsedPeriod, withCriteria } from "./sources";
import { base, byStage, outline, setup, sumOfAmount, without } from "./test-setup";

type Setup = ReturnType<typeof setup>;
const count = { function: "count" } as const;
function as<S extends ComponentResult["state"]>(result: ComponentResult, state: S) {
  if (result.state !== state) throw new Error(JSON.stringify(result));
  return result as Extract<ComponentResult, { state: S }>;
}
const lister =
  ({ service, options }: Setup, component: Partial<DashboardComponent>, extra = {}) =>
  async (request: object) =>
    (
      await componentRecords(
        service,
        { ...base, ...component },
        { component: "c", ...request },
        { ...options, ...extra },
      )
    )?.rowCount;
const won = { field: "Stage", comparator: "equal", value: "Closed Won" } as const;

describe("cohort over durations", () => {
  it("counts from the first period, including month ends", () => {
    expect(elapsedPeriod("2026-01-01", "2026-01-01", "day")).toBe(1);
    expect(elapsedPeriod("2026-01-01", "2026-01-07", "week")).toBe(1);
    expect(elapsedPeriod("2026-01-01", "2026-01-08", "week")).toBe(2);
    expect(elapsedPeriod("2026-01-31", "2026-02-27", "month")).toBe(1);
    expect(elapsedPeriod("2026-01-31", "2026-02-28", "month")).toBe(2);
    expect(elapsedPeriod("2025-05-10", "2026-05-09", "year")).toBe(1);
    expect(elapsedPeriod("2026-01-02", "2026-01-01", "day")).toBeNull();
  });

  it("puts records into days since a date, with a second number and metrics", async () => {
    const test = setup();
    // Created on 15 March 2026 in Istanbul.
    await test.deal("a", { Closing_Date: "2026-03-15", Amount: 10, Stage: "Closed Won" });
    await test.deal("b", { Closing_Date: "2026-03-17", Amount: 20 });
    await test.deal("c", { Closing_Date: "2026-03-17", Amount: 5, Stage: "Closed Won" });
    await test.deal("late", { Closing_Date: "2026-04-30", Amount: 1 });
    await test.deal("early", { Closing_Date: "2026-03-01", Amount: 2 });
    const cohort = {
      type: "cohort",
      style: "advanced",
      grouping: { field: "Created_Time", direction: "asc", unit: "month" },
      measure: count,
      criteria: won,
      against: { measure: count, criteria: null },
      metrics: [{ measure: sumOfAmount, criteria: null }],
      elapsed: { from: "Created_Time", to: "Closing_Date", unit: "day", first: 1, last: 4 },
    } satisfies Partial<DashboardComponent>;
    const result = as(await test.run(cohort), "cohort");
    expect(result.columns.map(({ duration }) => duration)).toEqual([1, 2, 3, 4]);
    const [row] = result.rows;
    expect(row).toMatchObject({ key: "2026-03-01", amount: 2, against: 5, metrics: [38] });
    expect(row?.cells.map((cell) => cell && [cell.amount, cell.against])).toEqual([
      [1, 1],
      null,
      [1, 2],
      null,
    ]);
    expect(result.totals).toEqual([1, 0, 1, 0]);
    expect(result.currency).not.toBeNull();
    const listed = lister(test, cohort);
    expect(await listed({ group: "2026-03-01", breakdown: "3" })).toBe(1);
    expect(await listed({ group: "2026-03-01" })).toBe(2);
    const plain = as(await test.run({ ...cohort, criteria: null }), "cohort");
    expect(plain.unplaced).toBe(2);
    expect(await test.run(cohort, {}, without(test.service, "Closing_Date"))).toMatchObject({
      reason: "restricted",
    });
  });
});

it("merges values into categories and lists their records", async () => {
  const test = setup();
  await test.deal("a", { Amount: 10 });
  await test.deal("b", { Amount: 20, Stage: "Needs Analysis" });
  await test.deal("c", { Amount: 300, Stage: "Closed Won" });
  const zone = {
    type: "zone",
    style: "advanced",
    grouping: byStage,
    measure: sumOfAmount,
    second: count,
    size: { function: "max", field: "Amount" },
    categories: [{ name: "Early", values: ["Qualification", "Needs Analysis"] }],
  } satisfies Partial<DashboardComponent>;
  const result = await test.ready(zone);
  expect(outline(result).sort()).toEqual([
    ["Closed Won", 1, 300],
    ["category:0", 2, 30],
  ]);
  const at = result.points.findIndex((point) => point.key === "category:0");
  expect([result.second?.amounts[at], result.size?.amounts[at]]).toEqual([2, 20]);
  expect(await lister(test, zone)({ group: "category:0" })).toBe(2);
  const ranges = {
    ...zone,
    grouping: { field: "Amount", direction: "asc" },
    categories: [
      { name: "Small", from: null, to: 20 },
      { name: "Large", from: 20, to: null },
    ],
  } satisfies Partial<DashboardComponent>;
  expect(
    outline(await test.ready(ranges))
      .map(([key, records]) => [key, records])
      .sort(),
  ).toEqual([
    ["category:0", 1],
    ["category:1", 2],
  ]);
});

describe("anomaly detector with more options", () => {
  const detector = {
    type: "anomaly",
    dateField: "Closing_Date",
    grouping: { field: "Closing_Date", direction: "asc", unit: "month" },
    period: { from: "2026-01-01", to: "2026-02-28" },
  } satisfies Partial<DashboardComponent>;

  it("judges a ratio of two measures", async () => {
    const test = setup();
    await test.deal("a", { Closing_Date: "2026-01-05", Stage: "Closed Won" });
    await test.deal("b", { Closing_Date: "2026-01-06" });
    await test.deal("c", { Closing_Date: "2026-02-05" });
    const result = await test.ready({
      ...detector,
      criteria: won,
      ratio: { module: "Deals", measure: count, dateField: "Closing_Date", criteria: null },
    });
    expect(result.points.map((point) => point.amount)).toEqual([0.5, 0]);
    expect(result.amount).toBe(0.3333);
    expect(result.ratio?.map(({ module }) => module)).toEqual(["Deals", "Deals"]);
  });

  it("draws a line for every group and lists the records of its points", async () => {
    const test = setup();
    await test.deal("a", { Closing_Date: "2026-01-05", Stage: "Closed Won" });
    await test.deal("b", { Closing_Date: "2026-02-06" });
    await test.deal("c", { Closing_Date: "2026-02-05" });
    const component = { ...detector, split: byStage };
    const result = await test.ready(component);
    expect(
      result.series?.map(({ key, points }) => [key, ...points.map((point) => point.amount)]),
    ).toEqual([
      ["Qualification", 0, 2],
      ["Closed Won", 1, 0],
    ]);
    const listed = lister(test, component);
    expect(await listed({ group: "2026-02-01", breakdown: "Qualification" })).toBe(2);
    expect(await listed({ group: "2026-02-01" })).toBe(2);
    expect(await test.run(component, {}, without(test.service, "Stage"))).toMatchObject({
      reason: "restricted",
    });
  });
});

describe("comparator", () => {
  const row = {
    title: "Deals",
    module: "Deals",
    criteria: null,
    measure: count,
    dateField: "Closing_Date",
  };
  const amounts = async (test: Setup, component: Partial<DashboardComponent>, extra = {}) =>
    as(await test.run({ type: "comparator", ...component }, extra), "comparator").lines.map(
      (line) => (line.hidden ? "hidden" : line.cells.map((cell) => cell.amount)),
    );
  const fill = async (test: Setup) => {
    await test.deal("a", { Amount: 10, Closing_Date: "2025-12-31" });
    await test.deal("b", { Amount: 20, Closing_Date: "2026-01-01", Owner: "rep-two" });
    await test.deal("c", { Amount: 30, Closing_Date: "2026-02-28", Stage: "Closed Won" });
  };

  it("sets people, roles, values and periods side by side", async () => {
    const test = setup();
    await fill(test);
    const rows = [row, { ...row, title: "Amount", measure: sumOfAmount }];
    const roles = async () => ({
      names: new Map([
        ["sales", "Sales"],
        ["support", "Support"],
      ]),
      of: new Map([
        ["rep-one", "sales"],
        ["rep-two", "sales"],
      ]),
    });
    const cases = [
      [{ by: "users", values: ["rep-one", "rep-two"] }, [2, 1], [40, 20]],
      [{ by: "roles", values: ["sales", "support"] }, [3, 0], [60, 0]],
      [
        { by: "picklist", field: "Stage", values: ["Closed Won", "Qualification"] },
        [1, 2],
        [30, 30],
      ],
      [{ by: "time", unit: "year", values: ["2025-01-01", "2026-01-01"] }, [1, 2], [10, 50]],
      [
        {
          by: "custom",
          values: [
            { from: "2025-12-01", to: "2026-01-01" },
            { from: "2026-02-01", to: "2026-02-28" },
          ],
        },
        [2, 1],
        [30, 30],
      ],
    ] as const;
    for (const [comparison, ...expected] of cases) {
      const component = { type: "comparator", comparison, rows } as const;
      expect(await amounts(test, component, { roles })).toEqual(expected);
      // The records behind the first number of the first line.
      const result = as(await test.run(component, { roles }), "comparator");
      const listed = lister(test, component, { roles });
      for (const [index, column] of result.columns.entries())
        expect(await listed({ row: 0, group: column.key })).toBe(expected[0][index]);
    }
  });

  it("hides only the lines a person may not see", async () => {
    const test = setup();
    await fill(test);
    const component = {
      type: "comparator",
      comparison: { by: "users", values: ["rep-one", "rep-two"] },
      rows: [row, { ...row, title: "Amount", measure: sumOfAmount }],
    } as const;
    const result = as(await test.run(component, {}, without(test.service, "Amount")), "comparator");
    expect(result.lines.map((line) => line.hidden)).toEqual([false, true]);
    expect(await test.run(component, { canViewModule: () => false })).toMatchObject({
      state: "unavailable",
    });
  });
});

it("follows records through stages from their timeline", async () => {
  const test = setup();
  const stage = {
    type: "stage",
    stages: { field: "Stage", won: ["Closed Won"], lost: ["Closed Lost"], days: 2 },
  } satisfies Partial<DashboardComponent>;
  // Two days in the first stage, then five in the next.
  const one = await test.deal("one", {}, "2026-03-01T09:00:00Z");
  await test.edit("Deals", one, "2026-03-03T09:00:00Z", { Stage: "Needs Analysis" });
  await test.edit("Deals", one, "2026-03-08T09:00:00Z", { Stage: "Closed Won" });
  await test.deal("two", {}, "2026-03-15T09:00:00Z");
  const changes = (module: string, field: string) => recordFieldChanges(test.ctx, module, field);
  const result = as(await test.run(stage, { changes }), "stage");
  const rowOf = (name: string) => result.summary.rows.find((row) => row.stage === name);
  expect(rowOf("Qualification")).toMatchObject({
    total: 2,
    forward: 1,
    counts: { moved: 1, delayed: 0, waiting: 1, stalled: 0 },
  });
  expect(rowOf("Needs Analysis")).toMatchObject({ total: 1, won: 1, counts: { delayed: 1 } });
  expect(result.summary).toMatchObject({ records: 2, won: 1, lost: 0, incomplete: 0 });
  const listed = lister(test, stage, { changes });
  expect(await listed({ group: "Qualification" })).toBe(2);
  expect(await listed({ group: "Needs Analysis", breakdown: "delayed" })).toBe(1);
  expect(await listed({ breakdown: "outside" })).toBe(0);
  // Without a recorded history the present stage counts from the creation, and it says so.
  const blind = as(await test.run(stage), "stage");
  expect(blind.summary.incomplete).toBe(2);
  expect(await test.run(stage, { changes }, without(test.service, "Stage"))).toMatchObject({
    reason: "restricted",
  });
});

it("applies the filter of a viewer to every number", async () => {
  const component = {
    ...base,
    criteria: won,
    rows: [{ ...base, title: "Row" }],
    against: { measure: count, criteria: null },
  };
  const extra = { field: "Owner", comparator: "equal", value: "x" } as const;
  const narrowed = withCriteria(component, extra);
  expect(narrowed.criteria).toEqual({ groupOperator: "and", group: [won, extra] });
  expect([narrowed.rows[0]?.criteria, narrowed.against?.criteria]).toEqual([extra, extra]);
  expect(withCriteria(component, null)).toBe(component);
});

it("stays fast with more than 5,000 records", async () => {
  const test = setup();
  const records = Array.from({ length: 6000 }, (_, index) => ({
    id: `r${index}`,
    fields: {
      Stage: index % 3 ? "Qualification" : "Closed Won",
      Amount: index % 100,
      Owner: index % 2 ? "rep-one" : "rep-two",
      Created_Time: new Date(Date.UTC(2026, 0, 1 + (index % 70), 9)).toISOString(),
      Closing_Date: "2026-03-10",
    },
  }));
  const source = {
    ...test.service,
    getModule: (module: string) => test.service.getModule(module),
    getHomeCurrency: () => test.service.getHomeCurrency(),
    readAll: async () => records as unknown as Awaited<ReturnType<typeof test.service.readAll>>,
  };
  const history = new Map(
    records.map(({ id }) => [
      id,
      {
        complete: true,
        changes: [{ at: "2026-03-14T00:00:00Z", old: "Qualification", new: "Closed Won" }],
      },
    ]),
  );
  const start = performance.now();
  const kinds: Partial<DashboardComponent>[] = [
    { type: "zone", grouping: byStage, second: sumOfAmount },
    {
      type: "cohort",
      grouping: { field: "Created_Time", direction: "asc", unit: "month" },
      elapsed: { from: "Created_Time", to: "Closing_Date", unit: "week", first: 1, last: 10 },
    },
    {
      type: "comparator",
      comparison: { by: "users", values: ["rep-one", "rep-two"] },
      rows: [{ ...base, title: "All" }],
    },
    { type: "stage", stages: { field: "Stage", won: ["Closed Won"], lost: [], days: 1 } },
  ];
  for (const kind of kinds) {
    const result = await test.run(kind, { changes: async () => history }, source);
    expect(result.state).not.toBe("unavailable");
  }
  expect(performance.now() - start).toBeLessThan(5000);
});
