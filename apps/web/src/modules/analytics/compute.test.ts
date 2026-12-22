import { randomUUID } from "node:crypto";
import type { DashboardComponent } from "@crm/core/dashboards";
import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it } from "vitest";
import { executeReport, type ReportSource } from "@/modules/reports/record-port";
import { type ComputeOptions, componentRecords, computeComponent, sharedSource } from "./compute";
import type { ReadyResult } from "./port";
import { ORG_OVERVIEW } from "./ready-made";

const NOW = "2026-03-15T12:00:00Z";
const base: DashboardComponent = {
  id: "c",
  type: "column",
  title: "Test",
  reportId: null,
  module: "Deals",
  criteria: null,
  measure: { function: "count" },
  dateField: "Created_Time",
  grouping: null,
  order: "group",
  limit: null,
  period: null,
  compare: false,
  target: null,
  rows: [],
  width: 6,
  height: 3,
};
const sumOfAmount = { function: "sum", field: "Amount" } as const;
const byStage = { field: "Stage", direction: "asc" } as const;

function setup() {
  const readable = new Set<string>();
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "dashboards-test",
    orgName: "Dashboards test",
    userId: "rep-one",
    role: "admin" as const,
  };
  let clock = NOW;
  const writer = createFixtureRecordService(ctx, {
    now: () => new Date(clock),
    listMemberIds: async () => ["rep-one", "rep-two"],
  });
  // Only the records of one test: the fixture service also holds sample records.
  const service: ReportSource = createFixtureRecordService(ctx, {
    canReadRecord: (_module, id) => readable.has(id),
  });
  const options: ComputeOptions = {
    now: new Date(NOW),
    timeZone: "Europe/Istanbul",
    ownerNames: new Map([
      ["rep-one", "Zeynep"],
      ["rep-two", "Ali"],
    ]),
    period: null,
    canViewModule: () => true,
    report: async () => null,
  };
  const lead = async (createdAt: string, input: RecordInput = {}) => {
    clock = createdAt;
    const record = await writer.create("Leads", { Last_Name: "L", Company: "C", ...input });
    readable.add(record.id);
    clock = NOW;
  };
  const deal = async (name: string, input: RecordInput) => {
    const account = await writer.create("Accounts", { Account_Name: "Account" });
    const record = await writer.create("Deals", {
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: name,
      Stage: "Qualification",
      Closing_Date: "2026-03-01",
      ...input,
    });
    readable.add(record.id);
  };
  const run = (
    patch: Partial<DashboardComponent>,
    extra: Partial<ComputeOptions> = {},
    source = service,
  ) => computeComponent(source, { ...base, ...patch }, { ...options, ...extra });
  const ready = async (...args: Parameters<typeof run>): Promise<ReadyResult> => {
    const result = await run(...args);
    if (result.state !== "ready") throw new Error(JSON.stringify(result));
    return result;
  };
  return { service, options, lead, deal, run, ready };
}
/** The same service as a person sees it whose profile hides one field. */
function without(service: ReportSource, hidden: string): ReportSource {
  return {
    getHomeCurrency: () => service.getHomeCurrency(),
    readAll: (module, query) => service.readAll(module, query),
    getModule: async (module) => {
      const metadata = await service.getModule(module);
      return { ...metadata, fields: metadata.fields.filter((f) => f.apiName !== hidden) };
    },
  };
}
const outline = (result: ReadyResult) =>
  result.points.map((point) => [point.key, point.count, point.amount]);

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
    expect(result.months).toEqual(["2025-12-01", "2026-01-01", "2026-02-01"]);
    expect(result.lines.map((line) => line.amounts)).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [0, 5, 0],
      [0, 0, 16],
    ]);
    expect(await names(monitor, { row: 4, group: "2026-02-01" })).toEqual(["b", "c"]);
    expect(await names(monitor, { row: 9 })).toBeUndefined();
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
