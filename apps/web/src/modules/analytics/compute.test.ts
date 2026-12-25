import { randomUUID } from "node:crypto";
import type { DashboardComponent } from "@crm/core/dashboards";
import type { ReportRelation } from "@crm/core/definitions";
import { relationKey } from "@crm/core/definitions/report-relations";
import { describe, expect, it } from "vitest";
import { executeReport, type ReportSource } from "@/modules/reports/record-port";
import { componentRecords, computeComponent, sharedSource } from "./compute";
import { base, byStage, outline, setup, sumOfAmount, without } from "./fixtures";
import type { ReadyResult } from "./port";
import { managerHome, ORG_OVERVIEW } from "./ready-made";

function reportWithNotes() {
  const test = setup();
  const deals: ReportRelation = {
    type: "child",
    module: "Deals",
    link: "Account_Name",
    include: "all",
  };
  const notes: ReportRelation = {
    type: "child",
    module: "Notes",
    link: "Parent_Id",
    include: "all",
    from: relationKey(deals),
  };
  const report = (chained = true) => ({
    module: "Accounts",
    criteria: null,
    related: chained ? [deals, notes] : [deals],
  });
  const extra = (chained: boolean) => ({ report: async () => report(chained) });
  const component = { module: "Accounts", reportId: "test-report" } as const;
  const account = async (name: string, stages: readonly string[], notesPerDeal = 2) => {
    const account = await test.writer.create("Accounts", {
      Account_Name: name,
      Industry: "Government/Military",
    });
    test.show(account.id);
    for (const Stage of stages) {
      const deal = await test.writer.create("Deals", {
        Deal_Name: Stage,
        Stage,
        Closing_Date: "2026-03-20",
        Account_Name: { module: "Accounts", id: account.id },
      });
      test.show(deal.id);
      for (let index = 0; index < notesPerDeal; index++) {
        const note = await test.writer.create("Notes", {
          Note_Content: "Detail",
          Parent_Id: { module: "Deals", id: deal.id },
        });
        test.show(note.id);
      }
    }
  };
  return {
    account,
    run: (patch: Partial<DashboardComponent>, chained = true) =>
      test.run({ ...component, ...patch }, extra(chained)),
    ready: (patch: Partial<DashboardComponent>, chained = true) =>
      test.ready({ ...component, ...patch }, extra(chained)),
    dealStage: { field: `${relationKey(deals)}.Stage`, direction: "asc" } as const,
  };
}

describe("dashboard counts over chained reports", () => {
  it("counts primary records in cohort, heatmap and stacked chart cells and column totals", async () => {
    const test = reportWithNotes();
    await test.account("Primary", ["Qualification", "Qualification"]);
    for (const type of ["cohort", "heatmap", "bar", "column"] as const) {
      const spec = {
        type,
        grouping: { field: "Industry", direction: "asc" },
        breakdown: test.dealStage,
      } as const;
      expect(await test.run(spec)).toMatchObject({
        state: "cohort",
        count: 1,
        amount: 1,
        rows: [{ count: 1, amount: 1, cells: [{ count: 1, amount: 1 }] }],
        totals: [1],
      });
      expect(await test.run(spec, false)).toMatchObject({
        state: "cohort",
        count: 2,
        amount: 2,
        rows: [{ count: 2, amount: 2, cells: [{ count: 2, amount: 2 }] }],
        totals: [2],
      });
    }
  });

  it("counts the filtered measure separately from the shared duration rows", async () => {
    const test = reportWithNotes();
    await test.account("Included", ["Qualification"]);
    await test.account("Comparison only", ["Qualification"]);
    const spec = {
      type: "cohort",
      grouping: { field: "Industry", direction: "asc" },
      criteria: { field: "Account_Name", comparator: "equal", value: "Included" },
      against: { measure: { function: "count" }, criteria: null },
      elapsed: { from: "Created_Time", to: "Modified_Time", unit: "day", first: 1, last: 1 },
    } as const;
    expect(await test.run(spec)).toMatchObject({
      state: "cohort",
      count: 2,
      amount: 1,
      rows: [{ count: 1, amount: 1, against: 2, cells: [{ count: 1, amount: 1, against: 2 }] }],
      totals: [1],
      unplaced: 0,
    });
  });

  it("plots primary record counts through the anomaly detector", async () => {
    const test = reportWithNotes();
    await test.account("Primary", ["Qualification"], 3);
    const spec = {
      type: "anomaly",
      grouping: { field: "Created_Time", direction: "asc", unit: "month" },
    } as const;
    const result = await test.ready(spec);
    expect(result).toMatchObject({ count: 1, amount: 1 });
    expect(outline(result)).toEqual([["2026-03-01", 1, 1]]);
  });

  it("counts a primary record in several omitted groups only once in Other", async () => {
    const test = reportWithNotes();
    await test.account("Across groups", [
      "Qualification",
      "Needs Analysis",
      "Closed Won",
      "Closed Lost",
    ]);
    await test.account("Hidden groups", ["Closed Won", "Closed Lost"]);
    await test.account("First group", ["Qualification"]);
    const spec = { type: "donut", grouping: test.dealStage, limit: 2 } as const;
    const result = await test.ready(spec);
    expect(result.points.map(({ key }) => key)).toEqual(["Qualification", "Needs Analysis"]);
    expect(result).toMatchObject({ count: 3, amount: 3, rest: { groups: 2, count: 2, amount: 2 } });
    expect(await test.ready(spec, false)).toMatchObject({
      count: 7,
      amount: 7,
      rest: { groups: 2, count: 4, amount: 4 },
    });
  });

  it("reads a stage timeline once per primary record", async () => {
    const test = reportWithNotes();
    await test.account("Primary", ["Qualification"]);
    expect(
      await test.run({
        type: "stage",
        stages: { field: "Industry", won: [], lost: [], days: 1 },
      }),
    ).toMatchObject({ state: "stage", summary: { records: 1, incomplete: 1 } });
  });
});

describe("dashboard numbers", () => {
  it("counts days in the organization's zone and compares with the previous period", async () => {
    const { lead, ready } = setup();
    // 00:30 on the first of March in Istanbul, still February in UTC.
    await lead("2026-02-28T21:30:00Z");
    await lead("2026-03-31T20:59:00Z");
    await lead("2026-02-28T20:59:00Z");
    await lead("2026-01-31T21:00:00Z");
    await lead("2026-01-31T20:59:00Z");
    const kpi = { type: "kpi", module: "Leads", compare: true } as const;
    const month = await ready({ ...kpi, period: "this_month" });
    expect(month.range).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(month.amount).toBe(2);
    expect(month.previous).toEqual({
      range: { from: "2026-02-01", to: "2026-02-28" },
      count: 2,
      amount: 2,
    });
    // The period of the whole dashboard wins over the component's own.
    const january = { from: "2026-01-01", to: "2026-01-31" };
    expect((await ready({ ...kpi, period: "this_month" }, { period: january })).amount).toBe(1);
    expect((await ready(kpi)).amount).toBe(5);
  });

  it("equals the report with the same settings", async () => {
    const { service, options, deal, ready } = setup();
    await deal("a", { Amount: 0.1 });
    await deal("b", { Amount: 0.2 });
    await deal("c", { Amount: 50, Stage: "Closed Won" });
    await deal("d", { Amount: null, Stage: "Closed Won" });
    for (const method of ["sum", "average", "min", "max"] as const) {
      const measure = { function: method, field: "Amount" };
      const report = await executeReport(
        service,
        {
          name: "Report",
          description: "",
          folder: "",
          module: "Deals",
          columns: ["Deal_Name"],
          criteria: null,
          grouping: [byStage],
          aggregates: [measure],
          sort: null,
        },
        { now: () => options.now, timeZone: options.timeZone, ownerNames: options.ownerNames },
      );
      const chart = await ready({ measure, grouping: byStage });
      expect(outline(chart)).toEqual(
        report.groups.map((group) => [group.key, group.count, group.aggregates[0]]),
      );
      expect([chart.count, chart.amount]).toEqual([report.rowCount, report.totals[0]]);
      expect(chart.currency).toBe(report.currency);
    }
    expect(outline(await ready({ measure: sumOfAmount, grouping: byStage }))).toEqual([
      ["Qualification", 2, 0.3],
      ["Closed Won", 2, 50],
    ]);
  });

  it("orders by value, cuts at the first N and says what is left", async () => {
    const { deal, ready } = setup();
    await deal("a", { Amount: 10 });
    await deal("b", { Amount: 30, Stage: "Needs Analysis" });
    await deal("c", { Amount: 20, Stage: "Closed Won" });
    await deal("d", { Amount: null, Stage: "Closed Lost" });
    const top = { measure: sumOfAmount, grouping: byStage, order: "value_desc", limit: 2 } as const;
    const chart = await ready(top);
    expect(outline(chart)).toEqual([
      ["Needs Analysis", 1, 30],
      ["Closed Won", 1, 20],
    ]);
    expect(chart.rest).toEqual({ groups: 2, count: 2, amount: 10 });
    expect(chart.amount).toBe(60);
    // Averages cannot be added up.
    const measure = { function: "average", field: "Amount" } as const;
    expect((await ready({ ...top, measure })).rest?.amount).toBeNull();
    // A group without any value comes last in both directions.
    const ascending = await ready({ ...top, order: "value_asc", limit: null });
    expect(ascending.points.map((point) => point.amount)).toEqual([10, 20, 30, null]);
  });

  it("keeps months without records on a time axis", async () => {
    const { deal, ready } = setup();
    await deal("a", { Amount: 5, Closing_Date: "2026-01-31" });
    await deal("b", { Amount: 7, Closing_Date: "2026-04-01" });
    const grouping = { field: "Closing_Date", direction: "asc", unit: "month" } as const;
    expect(outline(await ready({ measure: sumOfAmount, grouping }))).toEqual([
      ["2026-01-01", 1, 5],
      ["2026-02-01", 0, 0],
      ["2026-03-01", 0, 0],
      ["2026-04-01", 1, 7],
    ]);
    const lowest = await ready({ measure: { function: "min", field: "Amount" }, grouping });
    expect(lowest.points.map((point) => point.amount)).toEqual([5, null, null, 7]);
  });

  it("reads this quarter and the quarters of a time axis from the fiscal year", async () => {
    const { deal, service, options } = setup();
    for (const day of ["2025-10-31", "2025-11-01", "2026-02-01", "2026-04-30", "2026-05-01"])
      await deal(day, { Closing_Date: day });
    const fiscalYear = { kind: "standard", startMonth: 2, yearName: "start" } as const;
    const component: DashboardComponent = { ...base, dateField: "Closing_Date" };
    const quarter = await computeComponent(
      service,
      { ...component, type: "kpi", period: "this_quarter", compare: true },
      { ...options, fiscalYear },
    );
    expect(quarter).toMatchObject({ count: 2, previous: { count: 1 } });
    const axis = await computeComponent(
      service,
      { ...component, grouping: { field: "Closing_Date", direction: "asc", unit: "quarter" } },
      { ...options, fiscalYear },
    );
    // The quarter without a deal between the first and the second one is kept.
    expect(outline(axis as ReadyResult)).toEqual([
      ["2025-08-01", 1, 1],
      ["2025-11-01", 1, 1],
      ["2026-02-01", 2, 2],
      ["2026-05-01", 1, 1],
    ]);
  });

  it("follows the conditions of a stored report and notices when it is gone", async () => {
    const { deal, run, ready } = setup();
    await deal("a", { Amount: 5, Stage: "Closed Won" });
    await deal("b", { Amount: 7 });
    const report = async () => ({
      module: "Deals",
      criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as const,
    });
    const kpi = { type: "kpi", reportId: randomUUID(), measure: sumOfAmount } as const;
    expect((await ready(kpi, { report })).amount).toBe(5);
    expect(await run(kpi)).toMatchObject({ state: "unavailable", reason: "reportMissing" });
    const moved = async () => ({ module: "Leads", criteria: null });
    expect(await run(kpi, { report: moved })).toMatchObject({ reason: "reportMissing" });
    const part = {
      ...(await report()),
      name: "Pipeline",
      columns: ["Amount"],
      aggregates: [],
      sort: null,
    };
    const joined = async () => ({
      module: "Deals",
      criteria: null,
      joined: [part, { ...part, name: "Comparison" }],
    });
    expect(await run(kpi, { report: joined })).toMatchObject({ reason: "reportMissing" });
  });

  it("never answers with fields or modules the viewer may not see", async () => {
    const { service, deal, run } = setup();
    await deal("a", { Amount: 5 });
    const hidden = without(service, "Amount");
    const kpi = { type: "kpi", measure: sumOfAmount } as const;
    expect(await run(kpi, {}, hidden)).toMatchObject({ reason: "restricted" });
    const filtered = {
      type: "kpi",
      criteria: { field: "Amount", comparator: "greater_than", value: 1 },
    } as const;
    expect(await run(filtered, {}, hidden)).toMatchObject({ reason: "restricted" });
    expect(await run(kpi, { canViewModule: () => false })).toMatchObject({ reason: "forbidden" });
    // A monitor hides only the lines concerned.
    const monitor = ORG_OVERVIEW.components.find((item) => item.type === "monitor");
    const result = await run(monitor ?? {}, {}, hidden);
    if (result.state !== "monitor") throw new Error("Monitor expected");
    expect(result.lines.map((line) => line.hidden)).toEqual([false, false, false, true, true]);
    expect(JSON.stringify(result.lines.slice(3))).not.toContain("5,");
  });

  it("lists exactly the records behind every element", async () => {
    const { service, options, lead, deal, ready, run } = setup();
    await deal("a", { Amount: 5, Closing_Date: "2026-01-31", Stage: "Closed Won" });
    await deal("b", { Amount: 7, Closing_Date: "2026-02-01" });
    await deal("c", { Amount: 9, Closing_Date: "2026-02-28" });
    await lead("2026-03-10T10:00:00Z", { Lead_Source: "Partner" });
    await lead("2026-03-10T10:00:00Z", {});
    const list = async (patch: Partial<DashboardComponent>, request: object = {}) =>
      componentRecords(service, { ...base, ...patch }, { component: "c", ...request }, options);
    const names = async (...args: Parameters<typeof list>) =>
      (await list(...args))?.rows.map((row) => row.values[0]).sort();

    const monthly = {
      measure: sumOfAmount,
      grouping: { field: "Closing_Date", direction: "asc", unit: "month" },
    } as const;
    for (const point of (await ready(monthly)).points) {
      const found = await list(monthly, { group: point.key });
      expect([found?.rowCount, found?.rows.length]).toEqual([point.count, point.count]);
      expect(found?.totals).toEqual([point.amount]);
    }
    expect(await names(monthly, { group: "2026-02-01" })).toEqual(["b", "c"]);
    expect(await names(monthly, { group: "1999-01-01" })).toEqual([]);

    const sources = {
      module: "Leads",
      grouping: { field: "Lead_Source", direction: "asc" },
    } as const;
    expect((await list(sources, { group: null }))?.rowCount).toBe(1);
    expect((await list(sources))?.rowCount).toBe(2);

    const monitor = ORG_OVERVIEW.components.find((item) => item.type === "monitor");
    if (!monitor) throw new Error("Monitor missing");
    const result = await run(monitor);
    if (result.state !== "monitor") throw new Error("Monitor expected");
    // The current month is the last of the three.
    expect(result.months).toEqual(["2026-01-01", "2026-02-01", "2026-03-01"]);
    expect(result.lines.map((line) => line.amounts)).toEqual([
      [0, 0, 2],
      [0, 0, 3],
      [1, 0, 0],
      [5, 0, 0],
      [0, 16, 0],
    ]);
    expect(await names(monitor, { row: 4, group: "2026-02-01" })).toEqual(["b", "c"]);
    expect(await names(monitor, { row: 9 })).toBeUndefined();
  });

  it("puts the last four quarters of the manager's page side by side", async () => {
    const { deal, run, service, options } = setup();
    await deal("a", { Amount: 5, Closing_Date: "2025-08-31", Stage: "Closed Won" });
    await deal("b", { Amount: 7, Closing_Date: "2026-02-01", Stage: "Closed Won" });
    await deal("c", { Amount: 9, Closing_Date: "2025-03-31", Stage: "Closed Won" });
    const { components } = managerHome("2026-03-15");
    const quarters = components.find((item) => item.type === "monitor");
    if (!quarters) throw new Error("Monitor missing");
    const result = await run(quarters);
    if (result.state !== "monitor") throw new Error("Monitor expected");
    expect(result.unit).toBe("quarter");
    expect(result.months).toEqual(["2025-04-01", "2025-07-01", "2025-10-01", "2026-01-01"]);
    expect(result.lines.map(({ title }) => title)).toEqual([
      "leadsCreated",
      "dealsCreated",
      "dealsWon",
      "quarterRevenue",
    ]);
    expect(result.lines.slice(2).map((line) => line.amounts)).toEqual([
      [0, 1, 0, 1],
      [0, 5, 0, 7],
    ]);
    const found = await componentRecords(
      service,
      quarters,
      { component: quarters.id, row: 3, group: "2025-07-01" },
      options,
    );
    expect(found?.rows.map((row) => row.values[0])).toEqual(["a"]);
  });

  it("reads each set of records once for a whole dashboard", async () => {
    const { service, options, deal } = setup();
    await deal("a", { Amount: 5 });
    const reads: string[] = [];
    const counting: ReportSource = {
      getModule: (module) => service.getModule(module),
      getHomeCurrency: () => service.getHomeCurrency(),
      readAll: (module, query) => {
        reads.push(module);
        return service.readAll(module, query);
      },
    };
    const components = [
      { ...base, id: "1", grouping: byStage },
      { ...base, id: "2", measure: sumOfAmount, grouping: byStage },
      { ...base, id: "3", type: "kpi" as const, measure: sumOfAmount },
    ];
    const source = sharedSource(counting, components);
    const results = await Promise.all(
      components.map((component) => computeComponent(source, component, options)),
    );
    expect(reads).toEqual(["Deals"]);
    expect(results.map((result) => result.state === "ready" && result.amount)).toEqual([1, 5, 5]);
  });
});

describe("cohort", () => {
  const byMonth = (field: string) => ({ field, direction: "asc", unit: "month" }) as const;

  it("puts every record in one cell, with the totals of the report", async () => {
    const { deal, ready, run, service, options } = setup();
    await deal("a", { Stage: "Qualification", Lead_Source: "Partner", Amount: 0.1 });
    await deal("b", { Stage: "Qualification", Lead_Source: "Partner", Amount: 0.2 });
    await deal("c", { Stage: "Closed Won", Lead_Source: "Partner", Amount: 5 });
    await deal("d", { Stage: "Closed Won", Amount: 7 });
    const cohort = {
      type: "cohort",
      measure: sumOfAmount,
      grouping: byStage,
      breakdown: { field: "Lead_Source", direction: "asc" },
    } as const;
    const result = await run(cohort);
    if (result.state !== "cohort") throw new Error(result.state);
    expect(result.elapsed).toBeNull();
    expect(result.columns.map((column) => column.key)).toEqual(["Partner", null]);
    expect(
      result.rows.map((row) => [row.key, row.amount, ...row.cells.map((cell) => cell?.amount)]),
    ).toEqual([
      ["Qualification", 0.3, 0.3, undefined],
      ["Closed Won", 12, 5, 7],
    ]);
    expect(result.totals).toEqual([5.3, 7]);
    const { breakdown: _, ...column } = { ...cohort, type: "column" } as const;
    expect(result.amount).toBe((await ready(column)).amount);
    // The records behind a cell, a row and all of it.
    const listed = async (request: object) =>
      (
        await componentRecords(
          service,
          { ...base, ...cohort },
          { component: "c", ...request },
          options,
        )
      )?.rowCount;
    expect(await listed({ group: "Qualification", breakdown: "Partner" })).toBe(2);
    expect(await listed({ group: "Closed Won", breakdown: null })).toBe(1);
    expect(await listed({ group: "Closed Won" })).toBe(2);
    expect(await listed({ group: "Qualification", breakdown: null })).toBe(0);
    expect(await listed({})).toBe(4);
    const top = await run({ ...cohort, order: "value_desc", limit: 1 });
    expect(top).toMatchObject({ rows: [{ key: "Closed Won" }], rest: { groups: 1, amount: 0.3 } });
    expect(await run(cohort, {}, without(service, "Lead_Source"))).toMatchObject({
      state: "unavailable",
      reason: "restricted",
    });
  });

  it("counts the periods since the row's own one for two dates", async () => {
    const { deal, run } = setup();
    // Created in March 2026, all of them.
    await deal("now", { Closing_Date: "2026-03-20" });
    await deal("later", { Closing_Date: "2026-05-02" });
    await deal("before", { Closing_Date: "2026-01-31" });
    const result = await run({
      type: "cohort",
      grouping: byMonth("Created_Time"),
      breakdown: byMonth("Closing_Date"),
    });
    if (result.state !== "cohort") throw new Error(result.state);
    expect(result).toMatchObject({ elapsed: "month", totals: null });
    expect(result.columns.map((column) => column.offset)).toEqual([-2, 0, 2]);
    expect(result.rows).toMatchObject([
      {
        key: "2026-03-01",
        cells: [
          { key: "2026-01-01", count: 1 },
          { key: "2026-03-01", count: 1 },
          { key: "2026-05-01", count: 1 },
        ],
      },
    ]);
  });
});

it("places every group of a quadrant by two measures", async () => {
  const { deal, ready } = setup();
  await deal("a", { Stage: "Qualification", Amount: 10 });
  await deal("b", { Stage: "Qualification", Amount: 20 });
  await deal("c", { Stage: "Closed Won", Amount: 100, Probability: 100 });
  await deal("d", { Stage: "Closed Lost" });
  const both = async (
    measure: DashboardComponent["measure"],
    second: DashboardComponent["measure"],
  ) => {
    const result = await ready({ type: "quadrant", grouping: byStage, measure, second });
    return result.points.map((point, index) => [
      point.key,
      point.amount,
      result.second?.amounts[index],
    ]);
  };
  const rows = [
    ["Qualification", 30, 2],
    ["Closed Won", 100, 1],
    ["Closed Lost", null, 1],
  ];
  expect(await both(sumOfAmount, { function: "count" })).toEqual(rows);
  expect(await both({ function: "count" }, sumOfAmount)).toEqual(
    rows.map(([key, y, x]) => [key, x, y]),
  );
  expect(await both(sumOfAmount, { function: "max", field: "Amount" })).toEqual([
    ["Qualification", 30, 20],
    ["Closed Won", 100, 100],
    ["Closed Lost", null, null],
  ]);
});

describe("anomaly detector", () => {
  const detector = {
    type: "anomaly",
    module: "Leads",
    grouping: { field: "Created_Time", direction: "asc", unit: "month" },
  } as const;

  it("judges the shown months by those before them, also outside the period", async () => {
    const { lead, ready } = setup();
    const months = { "2025-08": 5, "2025-09": 5, "2025-10": 5, "2025-11": 5, "2025-12": 8 };
    for (const [month, count] of Object.entries(months))
      for (let index = 0; index < count; index++) await lead(`${month}-10T10:00:00Z`);
    // Half past midnight on the first of March in Istanbul.
    await lead("2026-02-28T21:30:00Z");
    const result = await ready({ ...detector, period: "last_90_days" });
    // The first month is a whole one, so it can be compared.
    expect(result.range).toEqual({ from: "2025-12-01", to: "2026-03-15" });
    expect(outline(result)).toEqual([
      ["2025-12-01", 8, 8],
      ["2026-01-01", 0, 0],
      ["2026-02-01", 0, 0],
      ["2026-03-01", 1, 1],
    ]);
    // Nothing in January is news; March is not over.
    expect(result.bands?.map((band) => band?.flag)).toEqual(["high", "low", null, null]);
    expect(result.count).toBe(9);
    // Without a period every month is shown, the first ones without a judgement.
    const all = await ready(detector);
    expect(all.points).toHaveLength(8);
    expect(all.bands?.slice(0, 4)).toEqual([null, null, null, { low: 4.5, high: 5.5, flag: null }]);
    expect(all.count).toBe(29);
  });

  it("lists the records of a period and hides what the viewer may not see", async () => {
    const { lead, run, service, options } = setup();
    await lead("2026-02-10T10:00:00Z");
    await lead("2026-03-10T10:00:00Z");
    const stored = { ...base, ...detector, period: "last_30_days" } as const;
    const request = { component: "c", group: "2026-02-01" };
    expect((await componentRecords(service, stored, request, options))?.rowCount).toBe(1);
    expect(await run(stored, {}, without(service, "Created_Time"))).toMatchObject({
      reason: "restricted",
    });
    expect(await run(stored, { canViewModule: () => false })).toMatchObject({
      reason: "forbidden",
    });
  });
});
