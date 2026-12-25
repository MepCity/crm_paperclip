import { randomUUID } from "node:crypto";
import { type ReportInput, validateReportDefinition } from "@crm/core/definitions";
import { categoryPath, type ReportCategory } from "@crm/core/definitions/report-categories";
import {
  recordCountPath,
  relationKey,
  reportFieldNames,
} from "@crm/core/definitions/report-relations";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import type { OrgContext, RecordInput } from "@crm/core/records";
import { CurrencyService } from "@crm/core/records/currency-service";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import english from "../../../messages/en/reports.json";
import turkish from "../../../messages/tr/reports.json";
import type { ReportResult } from "./port";
import { createReportPresenter, exportFile, exportRows, matrixLayout } from "./present";
import { currentReportId, isCloneable, READY_MADE_REPORTS } from "./ready-made";
import {
  executeReport,
  MAX_MATRIX_COLUMNS,
  PREVIEW_ROWS,
  type ReportRunOptions,
  type ReportSource,
} from "./record-port";
import { createReportBackend } from "./test-backend";

const TAG = "Report test";
const base: ReportInput = {
  name: "Test",
  description: "",
  module: "Deals",
  columns: ["Deal_Name", "Amount"],
  // Only the records of one test: the fixture service also holds sample records.
  criteria: { field: "Deal_Name", comparator: "starts_with", value: TAG },
  grouping: [],
  aggregates: [],
  sort: null,
  folder: "",
};

function setup(instant = "2026-03-15T12:00:00Z") {
  const readable = new Set<string>();
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "reports-test",
    orgName: "Reports test",
    userId: "rep-one",
    role: "admin" as const,
  };
  const service = createFixtureRecordService(ctx, {
    now: () => new Date(instant),
    listMemberIds: async () => ["rep-one", "rep-two"],
  });
  const scoped = createFixtureRecordService(ctx, {
    now: () => new Date(instant),
    canReadRecord: (_module, id) => readable.has(id),
  });
  const options: ReportRunOptions = {
    now: () => new Date(instant),
    timeZone: "Europe/Istanbul",
    ownerNames: new Map([
      ["rep-one", "Zeynep"],
      ["rep-two", "Ali"],
    ]),
  };
  async function create(module: string, input: RecordInput, visible = true) {
    const record = await service.create(module, input);
    if (visible) readable.add(record.id);
    return record;
  }
  const deal = async (name: string, input: RecordInput, visible = true) => {
    const account = await service.create("Accounts", { Account_Name: `${TAG} account` });
    return create(
      "Deals",
      {
        Account_Name: { module: "Accounts", id: account.id },
        Deal_Name: `${TAG} ${name}`,
        Stage: "Qualification",
        Closing_Date: "2026-03-01",
        ...input,
      },
      visible,
    );
  };
  const run = (
    input: Partial<ReportInput>,
    extra: ReportRunOptions = {},
    reader: ReportSource = scoped,
  ) => executeReport(reader, { ...base, ...input }, { ...options, ...extra });
  const runReady = (number: number) => {
    const report = READY_MADE_REPORTS.find(({ id }) => id === `sample-report-${number}`);
    if (!report) throw new Error("Unknown report");
    return executeReport(scoped, { ...report.input, id: report.id }, options, report);
  };
  return {
    ctx,
    options,
    scoped,
    create,
    deal,
    run,
    runReady,
    setInstant: (value: string) => {
      instant = value;
    },
  };
}

it("groups calendar quarters in the reader's zone and uses the same keys for chart, CSV and drill-down", async () => {
  const test = setup("2026-03-31T21:00:00Z");
  const april = await test.deal("April", {});
  test.setInstant("2026-03-31T20:59:59Z");
  const march = await test.deal("March", {});
  test.setInstant("2026-10-01T00:00:00Z");
  const october = await test.deal("October", {});
  const quarter = { field: "Created_Time", direction: "asc", unit: "calendar_quarter" } as const;
  const chart = {
    type: "column",
    grouping: quarter,
    measure: { function: "count" },
    order: "group",
    limit: null,
  } as const;
  const fiscalYear = { kind: "standard", startMonth: 2, yearName: "start" } as const;
  const summary = await test.run({ grouping: [quarter] }, { chart, fiscalYear });
  expect(summary.groups.map(({ key }) => key)).toEqual(["2026-01-01", "2026-04-01", "2026-10-01"]);
  expect(summary.rows.map(({ id }) => id)).toEqual([march.id, april.id, october.id]);
  expect(summary.chart?.drawing?.points.map(({ key, count }) => [key, count])).toEqual([
    ["2026-01-01", 1],
    ["2026-04-01", 1],
    ["2026-07-01", 0],
    ["2026-10-01", 1],
  ]);
  const fiscal = await test.run({ grouping: [{ ...quarter, unit: "quarter" }] }, { fiscalYear });
  expect(fiscal.groups.map(({ key, count }) => [key, count])).toEqual([
    ["2026-02-01", 2],
    ["2026-08-01", 1],
  ]);
  const matrix = await test.run({ grouping: [{ ...quarter, axis: "column" }] }, { fiscalYear });
  expect(matrix.matrix?.columns.map(({ key }) => key)).toEqual(
    summary.groups.map(({ key }) => key),
  );
  const drill = await test.run({}, { chart, fiscalYear, chartGroup: { key: "2026-04-01" } });
  expect(drill.rows.map(({ id }) => id)).toEqual([april.id]);
  const t = translator("tr");
  const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
  const presenter = createReportPresenter(
    summary,
    t,
    createMetadataDisplayAdapter(t, "tr"),
    format,
  );
  const rows = exportRows(summary, presenter, "details", {
    recordCount: "Count",
    subtotal: "Subtotal",
    total: "Total",
  });
  const file = exportFile("Quarters", "csv", rows, format);
  expect(await file.blob.text()).toContain("2026 Ç2");
});

it("counts distinct scalar values over each matrix subtotal and total, ignoring blank values", async () => {
  const test = setup();
  await test.deal("one", { Next_Step: "Repeated" });
  await test.deal("two", { Next_Step: "Repeated", Closing_Date: "2026-04-01" });
  await test.deal("three", { Next_Step: "Other", Closing_Date: "2026-04-01" });
  await test.deal("blank", { Stage: "Needs Analysis" });
  const aggregates = [{ field: "Next_Step", function: "unique" }] as const;
  const result = await test.run({
    aggregates,
    grouping: [
      { field: "Stage", direction: "asc" },
      { field: "Closing_Date", unit: "calendar_quarter", direction: "asc", axis: "column" },
    ],
  });
  expect(result.totals).toEqual([2]);
  const qualification = result.groups.find(({ key }) => key === "Qualification");
  expect(qualification?.aggregates).toEqual([2]);
  expect(qualification?.groups.map(({ aggregates }) => aggregates)).toEqual([[1], [2]]);
  expect(result.groups.find(({ key }) => key === "Needs Analysis")?.aggregates).toEqual([0]);
  expect(await test.run({ aggregates }, {}, without(test.scoped, "Next_Step"))).toMatchObject({
    aggregates: [],
    totals: [],
    notes: ["hiddenFields"],
  });
});

it("keeps a masked column out of unique totals and charts even when its mask can be lifted", async () => {
  const backend = createReportBackend();
  const ctx = backend.context();
  await backend.records().create("Accounts", { Account_Name: "Masked count", Phone: "1234567" });
  const query: ReportInput = {
    ...base,
    module: "Accounts",
    columns: ["Phone"],
    criteria: { field: "Account_Name", comparator: "equal", value: "Masked count" },
    aggregates: [{ field: "Phone", function: "unique" }],
  };
  for (const open of [false, true]) {
    const reader = createFixtureRecordService(ctx, {
      access: async () => ({
        ...(await backend.snapshot()),
        masks: new Map([
          [
            "Accounts",
            new Map([
              [
                "Phone",
                {
                  type: "phone" as const,
                  style: "full" as const,
                  count: null,
                  open,
                },
              ],
            ]),
          ],
        ]),
      }),
    });
    const result = await executeReport(reader, query, {
      cover: true,
      chart: {
        type: "column",
        order: "group",
        limit: null,
        measure: { field: "Phone", function: "unique" },
        grouping: { field: "Account_Name", direction: "asc" },
      },
    });
    expect(result).toMatchObject({
      rowCount: 1,
      aggregates: [],
      totals: [],
      notes: ["hiddenFields"],
      chart: { drawing: null },
    });
  }
});
/** The same service as a person sees it whose profile hides one field. */
function without(service: ReportSource, hidden: string): ReportSource {
  return new Proxy(service, {
    get(target, key) {
      if (key === "getModule")
        return async (module: string) => {
          const metadata = await target.getModule(module);
          return {
            ...metadata,
            fields: metadata.fields.filter((field) => field.apiName !== hidden),
          };
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
const firstColumn = (result: ReportResult) => result.rows.map((row) => row.values[0]);
const outline = (result: ReportResult) =>
  result.groups.map((group) => [group.key, group.count, group.aggregates, group.groups.length]);

describe("a matrix", () => {
  const levels: ReportInput["grouping"] = [
    { field: "Owner", direction: "asc" },
    { field: "Stage", direction: "asc" },
    { field: "Closing_Date", direction: "asc", unit: "year", axis: "column" },
  ];
  const aggregates: ReportInput["aggregates"] = [{ field: "Amount", function: "sum" }];
  async function fill() {
    const test = setup();
    const { deal } = test;
    await deal("a", { Amount: 1, Owner: "rep-one", Closing_Date: "2025-05-01" });
    await deal("b", { Amount: 2, Owner: "rep-one", Stage: "Closed Won" });
    await deal("c", { Amount: 4, Owner: "rep-one" });
    await deal("d", { Amount: 8, Owner: "rep-two" });
    await deal("hidden", { Amount: 16, Owner: "rep-two", Closing_Date: "2024-05-01" }, false);
    return test;
  }
  const figures = (result: ReportResult, subtotals = true) => {
    const layout = matrixLayout(result, subtotals);
    if (!layout) throw new Error("No matrix");
    return [...layout.lines, layout.total].map(({ subtotal, cells, total }) => [
      subtotal,
      ...cells.map((cell) => cell && [cell.count, cell.aggregates[0]]),
      [total.count, total.aggregates[0]],
    ]);
  };

  it("counts and adds up every cell, subtotal and total like a hand calculation", async () => {
    const { run } = await fill();
    const result = await run({ grouping: levels, aggregates });
    // The year of the hidden record has no column.
    expect(result.matrix?.columns.map(({ key }) => key)).toEqual(["2025-01-01", "2026-01-01"]);
    expect(figures(result)).toEqual([
      [null, null, [1, 8], [1, 8]],
      [0, null, [1, 8], [1, 8]],
      [null, [1, 1], [1, 4], [2, 5]],
      [null, null, [1, 2], [1, 2]],
      [0, [1, 1], [2, 6], [3, 7]],
      [null, [1, 1], [3, 14], [4, 15]],
    ]);
    const lines = matrixLayout(result, false)?.lines ?? [];
    expect(lines.map(({ opens }) => opens.map(({ span }) => span))).toEqual([[1, 1], [2, 1], [1]]);
    expect(figures(await run({ grouping: levels.slice(2), aggregates }))).toEqual([
      [null, [1, 1], [3, 14], [4, 15]],
    ]);
  });

  it("is exported as it is shown", async () => {
    const { run } = await fill();
    const result = await run({ grouping: levels.slice(1), aggregates });
    const display = createMetadataDisplayAdapter(translator("en"), "en");
    const presenter = createReportPresenter(
      result,
      translator("en"),
      display,
      formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT),
    );
    const words = { recordCount: "Count", subtotal: "Subtotal", total: "Total" };
    const rows = exportRows(result, presenter, "shown", words).map(({ cells }) => cells);
    const [years, heads, ...body] = rows;
    expect(years).toHaveLength(6);
    expect(heads?.filter((cell) => cell === "Count")).toHaveLength(3);
    expect(body).toEqual([
      ["Qualification", 1, 1, 2, 12, 3, 13],
      ["Closed Won", 0, null, 1, 2, 1, 2],
      ["Total", 1, 1, 3, 14, 4, 15],
    ]);
  });

  it("lists the groups below each other when there are too many columns", async () => {
    const { ctx, run } = setup();
    const result = await run(
      {
        criteria: null,
        grouping: [{ field: "Deal_Name", direction: "asc", axis: "column" }],
      },
      {},
      // With the sample records.
      createFixtureRecordService(ctx),
    );
    expect(result.matrix).toBeUndefined();
    expect(result.notes).toContain("tooManyColumns");
    expect(result.groups.length).toBeGreaterThan(MAX_MATRIX_COLUMNS);
  });
});

describe("a preview", () => {
  it("reads the first rows only, and says so when there are more", async () => {
    const { deal, run, scoped } = setup();
    for (let at = 0; at < PREVIEW_ROWS + 5; at++)
      await deal(String(at).padStart(2, "0"), { Amount: at });
    const limits: unknown[] = [];
    const reader: ReportSource = new Proxy(scoped, {
      get(target, key) {
        if (key === "readAll")
          return (...query: Parameters<ReportSource["readAll"]>) => {
            limits.push(query[1].limit);
            return target.readAll(...query);
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const first = await run({}, { preview: true }, reader);
    expect(first).toMatchObject({ rowCount: PREVIEW_ROWS, preview: true });
    // In an order of the report the first rows are only known at the end.
    const sort = { field: "Amount", direction: "desc" as const };
    const sorted = await run({ sort }, { preview: true }, reader);
    expect(sorted.rows[0]?.values[1]).toBe(PREVIEW_ROWS + 4);
    expect(sorted.rows).toHaveLength(PREVIEW_ROWS);
    expect(limits).toEqual([PREVIEW_ROWS + 1, undefined]);
    expect((await run({}, {}, reader)).rowCount).toBe(PREVIEW_ROWS + 5);
  });
});

describe("custom reports", () => {
  it("groups on two levels with sum, average, minimum and maximum like a hand calculation", async () => {
    const { deal, run } = setup();
    // Values chosen so that naive floating-point addition would show 0.30000000000000004.
    await deal("a", { Amount: 0.1, Owner: "rep-one", Stage: "Qualification" });
    await deal("b", { Amount: 0.2, Owner: "rep-one", Stage: "Qualification" });
    await deal("c", { Amount: 100, Owner: "rep-one", Stage: "Closed Won" });
    await deal("d", { Amount: 50.5, Owner: "rep-two", Stage: "Closed Won" });
    await deal("e", { Amount: null, Owner: "rep-two", Stage: "Closed Won" });
    const result = await run({
      grouping: [
        { field: "Stage", direction: "asc" },
        { field: "Owner", direction: "asc" },
      ],
      aggregates: [
        { field: "Amount", function: "sum" },
        { field: "Amount", function: "average" },
        { field: "Amount", function: "min" },
        { field: "Amount", function: "max" },
      ],
    });
    // Stages follow their configured order, owners their names (Ali before Zeynep).
    expect(outline(result)).toEqual([
      ["Qualification", 2, [0.3, 0.15, 0.1, 0.2], 1],
      ["Closed Won", 3, [150.5, 75.25, 50.5, 100], 2],
    ]);
    expect(
      result.groups[1]?.groups.map((group) => [group.key, group.count, group.aggregates]),
    ).toEqual([
      // One of the two has no amount: it counts as a record, not as a zero in the average.
      ["rep-two", 2, [50.5, 50.5, 50.5, 50.5]],
      ["rep-one", 1, [100, 100, 100, 100]],
    ]);
    expect(result.rowCount).toBe(5);
    expect(result.totals).toEqual([150.8, 37.7, 0.1, 100]);
    expect(result.currency).toMatch(/^[A-Z]{3}$/);
  });

  it("counts an OR filter exactly once per record, compared with a count by hand", async () => {
    const { scoped, deal, run } = setup();
    await deal("both", { Amount: 900, Stage: "Closed Won" });
    await deal("amount only", { Amount: 900 });
    await deal("stage only", { Amount: 1, Stage: "Closed Won" });
    await deal("neither", { Amount: 1 });
    const either: ReportInput["criteria"] = {
      groupOperator: "or",
      group: [
        { field: "Amount", comparator: "greater_than", value: 500 },
        { field: "Stage", comparator: "equal", value: "Closed Won" },
      ],
    };
    const result = await run({ criteria: either });
    const everything = await run({ criteria: null, columns: ["Deal_Name", "Amount", "Stage"] });
    const byHand = everything.rows.filter(
      ({ values }) => Number(values[1] ?? 0) > 500 || values[2] === "Closed Won",
    );
    expect(result.rowCount).toBe(byHand.length);
    expect(new Set(result.rows.map((row) => row.id)).size).toBe(result.rowCount);
    expect(result.rows.map((row) => row.id).sort()).toEqual(byHand.map((row) => row.id).sort());
    expect(firstColumn(result)).toEqual(
      expect.arrayContaining([`${TAG} both`, `${TAG} amount only`, `${TAG} stage only`]),
    );
    expect(firstColumn(result)).not.toContain(`${TAG} neither`);
    expect((await scoped.getModule("Deals")).fields.length).toBeGreaterThan(0);
  });

  it("puts records without a value into their own last group, in both directions", async () => {
    const { deal, run } = setup();
    await deal("a", { Amount: 5, Type: "New Business" });
    await deal("b", { Amount: 7, Type: null });
    for (const direction of ["asc", "desc"] as const) {
      const result = await run({
        grouping: [{ field: "Type", direction }],
        aggregates: [{ field: "Amount", function: "sum" }],
      });
      expect(outline(result)).toEqual([
        ["New Business", 1, [5], 0],
        [null, 1, [7], 0],
      ]);
    }
  });

  it("orders groups by their first summary, with equal ones by name and empty ones last", async () => {
    const { deal, run } = setup();
    await deal("a", { Amount: 5, Type: "New Business", Owner: "rep-one" });
    await deal("b", { Amount: 6, Type: "New Business", Owner: "rep-two" });
    await deal("c", { Amount: 40, Type: "Existing Business", Owner: "rep-one" });
    await deal("d", { Amount: 900, Type: null, Owner: "rep-one" });
    const grouped = (
      direction: "asc" | "desc",
      aggregates: ReportInput["aggregates"] = [{ field: "Amount", function: "sum" }],
    ) =>
      run({
        grouping: [
          { field: "Type", direction, by: "summary" },
          { field: "Owner", direction: "desc", by: "summary" },
        ],
        aggregates,
      });
    const highest = await grouped("desc");
    expect(highest.groups.map(({ key, start, count }) => [key, start, count])).toEqual([
      ["Existing Business", 0, 1],
      ["New Business", 1, 2],
      [null, 3, 1],
    ]);
    expect(highest.groups[1]?.groups.map(({ key }) => key)).toEqual(["rep-two", "rep-one"]);
    // A group still covers its own rows.
    expect(firstColumn(highest)).toEqual(["c", "b", "a", "d"].map((name) => `${TAG} ${name}`));
    expect((await grouped("asc")).groups.map(({ key }) => key)).toEqual([
      "New Business",
      "Existing Business",
      null,
    ]);
    // Without a summary the number of records decides; equal owners follow their names.
    const counted = await grouped("desc", []);
    expect(counted.groups.map(({ key }) => key)).toEqual([
      "New Business",
      "Existing Business",
      null,
    ]);
    expect(counted.groups[0]?.groups.map(({ key }) => key)).toEqual(["rep-two", "rep-one"]);
  });

  it("reports nothing, not zero, when no record has a number", async () => {
    const { deal, run } = setup();
    await deal("a", { Amount: null });
    const result = await run({ aggregates: [{ field: "Amount", function: "sum" }] });
    expect(result.totals).toEqual([null]);
    expect(
      await run({ criteria: { field: "Deal_Name", comparator: "equal", value: "none" } }),
    ).toMatchObject({ rowCount: 0, rows: [], groups: [] });
  });

  it("groups quarters and years by the fiscal year of the organization", async () => {
    const { deal, run } = setup();
    for (const day of ["2026-01-31", "2026-02-01", "2026-04-30", "2026-05-01", "2027-01-31"])
      await deal(day, { Closing_Date: day });
    const fiscalYear = { kind: "standard", startMonth: 2, yearName: "start" } as const;
    const keys = async (unit: "quarter" | "year") =>
      outline(
        await run(
          { grouping: [{ field: "Closing_Date", direction: "asc", unit }] },
          { fiscalYear },
        ),
      ).map(([key, count]) => [key, count]);
    expect(await keys("quarter")).toEqual([
      ["2025-11-01", 1],
      ["2026-02-01", 2],
      ["2026-05-01", 1],
      ["2026-11-01", 1],
    ]);
    expect(await keys("year")).toEqual([
      ["2025-02-01", 1],
      ["2026-02-01", 4],
    ]);
  });

  it("forms date groups in the organization's time zone", async () => {
    const { create, run } = setup();
    const event = (name: string, start: string) =>
      create("Events", {
        Event_Title: `${TAG} ${name}`,
        Start_DateTime: start,
        End_DateTime: "2026-12-31T00:00:00Z",
        Meeting_Venue__s: "In-office",
      });
    await event("last evening of March in UTC", "2026-03-31T22:30:00Z");
    await event("mid March", "2026-03-15T10:00:00Z");
    const grouped = (unit: "day" | "week" | "month" | "quarter" | "year", timeZone?: string) =>
      run(
        {
          module: "Events",
          columns: ["Event_Title"],
          criteria: { field: "Event_Title", comparator: "starts_with", value: TAG },
          grouping: [{ field: "Start_DateTime", direction: "asc", unit }],
        },
        timeZone ? { timeZone } : {},
      ).then((result) => result.groups.map((group) => group.key));
    // 22:30 UTC is already 1 April in Istanbul.
    expect(await grouped("day")).toEqual(["2026-03-15", "2026-04-01"]);
    expect(await grouped("month")).toEqual(["2026-03-01", "2026-04-01"]);
    expect(await grouped("quarter")).toEqual(["2026-01-01", "2026-04-01"]);
    // Weeks start on Monday: 15 March 2026 is a Sunday, 1 April a Wednesday.
    expect(await grouped("week")).toEqual(["2026-03-09", "2026-03-30"]);
    expect(await grouped("year")).toEqual(["2026-01-01"]);
    expect(await grouped("month", "UTC")).toEqual(["2026-03-01"]);
  });

  it("filters date-times by the day in the zone and keeps all-day events on their own day", async () => {
    const { create, run } = setup();
    const event = (name: string, start: string, end: string, input: RecordInput = {}) =>
      create("Events", {
        Event_Title: `${TAG} ${name}`,
        Start_DateTime: start,
        End_DateTime: end,
        Meeting_Venue__s: "In-office",
        ...input,
      });
    // 22:30 UTC on 31 March is 01:30 on 1 April in Istanbul.
    await event("after midnight", "2026-03-31T22:30:00Z", "2026-03-31T23:30:00Z");
    await event("before midnight", "2026-03-31T20:30:00Z", "2026-03-31T20:45:00Z");
    await event("all day", "2026-04-01T00:00:00Z", "2026-04-01T00:00:00Z", { All_day: true });
    const on = (value: string) =>
      run({
        module: "Events",
        columns: ["Event_Title", "Start_DateTime"],
        criteria: {
          groupOperator: "and",
          group: [
            { field: "Event_Title", comparator: "starts_with", value: TAG },
            { field: "Start_DateTime", comparator: "equal", value },
          ],
        },
      });
    const april = await on("2026-04-01");
    expect(firstColumn(april).sort()).toEqual([`${TAG} after midnight`, `${TAG} all day`]);
    expect(april.rows.find((row) => row.values[0] === `${TAG} all day`)?.values[1]).toBe(
      "2026-04-01",
    );
    expect(firstColumn(await on("2026-03-31"))).toEqual([`${TAG} before midnight`]);
  });

  it("sorts inside the groups and keeps records without the value last", async () => {
    const { deal, run } = setup();
    await deal("ten", { Amount: 10 });
    await deal("nine", { Amount: 9 });
    await deal("none", { Amount: null });
    const sorted = async (direction: "asc" | "desc") =>
      firstColumn(await run({ sort: { field: "Amount", direction } }));
    expect(await sorted("asc")).toEqual([`${TAG} nine`, `${TAG} ten`, `${TAG} none`]);
    expect(await sorted("desc")).toEqual([`${TAG} ten`, `${TAG} nine`, `${TAG} none`]);
  });

  it("covers every record in the totals although the screen lists a part", async () => {
    const { deal, run } = setup();
    for (let index = 1; index <= 105; index++) await deal(String(index), { Amount: index });
    const result = await run({ aggregates: [{ field: "Amount", function: "sum" }] }, { limit: 10 });
    expect(result.rows).toHaveLength(10);
    expect(result.rowCount).toBe(105);
    expect(result.totals).toEqual([5565]);
  });

  it("leaves out records the person may not read, also from the totals", async () => {
    const { deal, run } = setup();
    await deal("mine", { Amount: 1 });
    await deal("secret", { Amount: 1000 }, false);
    const result = await run({ aggregates: [{ field: "Amount", function: "sum" }] });
    expect(firstColumn(result)).toEqual([`${TAG} mine`]);
    expect(result.totals).toEqual([1]);
  });

  it("drops a hidden field everywhere and refuses to filter by it", async () => {
    const { scoped, deal, run } = setup();
    await deal("a", { Amount: 1000 });
    const reader = without(scoped, "Amount");
    const result = await run(
      {
        grouping: [{ field: "Amount", direction: "asc" }],
        aggregates: [{ field: "Amount", function: "sum" }],
        sort: { field: "Amount", direction: "asc" },
      },
      {},
      reader,
    );
    expect(result.columns.map((column) => column.field?.apiName)).toEqual(["Deal_Name"]);
    expect(result).toMatchObject({ groups: [], totals: [], notes: ["hiddenFields"], rowCount: 1 });
    expect(JSON.stringify(result.rows)).not.toContain("1000");
    const filtered = await run(
      { columns: ["Deal_Name"], criteria: { field: "Amount", comparator: "equal", value: 1000 } },
      {},
      reader,
    );
    expect(filtered).toMatchObject({ rowCount: 0, rows: [], notes: ["hiddenFilter"] });
  });
});

describe("ready-made reports", () => {
  it("shows the reports over mail as empty and says what is not recorded", async () => {
    const { create, runReady } = setup();
    await create("Contacts", { Last_Name: "Somebody" });
    for (const number of [59, 60, 63, 64, 65]) {
      const result = await runReady(number);
      expect(result, result.name).toMatchObject({ rowCount: 0, notes: ["untracked"], fixed: true });
      expect(result.columns.every(({ field }) => field === null)).toBe(true);
      expect(result.columns.length).toBeGreaterThan(3);
    }
  });

  it("counts calls, meetings, check-ins and tasks by day and person", async () => {
    const { create, runReady, scoped, options } = setup();
    const lead = await create("Leads", { Last_Name: "Lead", Company: "Co" });
    const call = (type: string, at: string, duration: string | null, input: RecordInput = {}) =>
      create("Calls", {
        Subject: "Call",
        Call_Type: type,
        Call_Start_Time: at,
        Call_Duration: duration,
        Who_Id: { module: "Leads", id: lead.id },
        Owner: "rep-one",
        ...input,
      });
    // 22:30 UTC on 10 March is 01:30 on 11 March in Istanbul.
    await call("Outbound", "2026-03-10T22:30:00Z", "01:30", { Outgoing_Call_Status: "Completed" });
    await call("Inbound", "2026-03-11T08:00:00Z", "00:30");
    await call("Missed", "2026-03-11T09:00:00Z", null);
    await call("Inbound", "2026-03-10T08:00:00Z", "01:00", { Owner: "rep-two" });
    await create("Events", {
      Event_Title: "Visit",
      Start_DateTime: "2026-03-11T10:00:00Z",
      End_DateTime: "2026-03-11T10:45:00Z",
      Meeting_Venue__s: "In-office",
      Owner: "rep-one",
    });
    const daily = await runReady(61);
    expect(daily.columns.map(({ label }) => label)).toEqual([
      ...["User", "Dialled", "Received Calls", "Total Call Duration", "Events", "Event Duration"],
      ...["Check-Ins", "Tasks Completed", "Sent", "Replied"],
    ]);
    expect(daily.rows.map(({ values }) => values)).toEqual([
      ["rep-one", 1, 1, 2, 1, 45, 0, 0, null, null],
      ["rep-two", 0, 1, 1, 0, 0, 0, 0, null, null],
    ]);
    expect(daily.groups.map(({ key, count }) => [key, count])).toEqual([
      ["2026-03-11", 1],
      ["2026-03-10", 1],
    ]);
    expect(daily.totals).toEqual([1, 2, 3, 1, 45, 0, 0]);
    expect(daily.notes).toEqual(["untracked"]);

    const people = await runReady(62);
    // Attended and missed calls of each person; what mail would add stays empty.
    expect(people.rows.map(({ values }) => values)).toEqual([
      ["rep-two", 1, 0, null, null],
      ["rep-one", 2, 1, null, null],
    ]);
    // A module or field that is closed to this person takes its columns along.
    const report = READY_MADE_REPORTS.find(({ id }) => id === "sample-report-61");
    if (!report) throw new Error("Unknown report");
    const calls = await executeReport(
      scoped,
      report.input,
      { ...options, canViewModule: (module) => module === "Calls" },
      report,
    );
    expect(calls.columns).toHaveLength(6);
    expect(calls.notes).toEqual(["untracked", "hiddenFields"]);
    const masked = await executeReport(
      without(scoped, "Closed_Time"),
      report.input,
      options,
      report,
    );
    expect(masked.columns.map(({ label }) => label)).not.toContain("Tasks Completed");
  });

  it("asks for check-ins only where they are the subject", async () => {
    const { create, runReady } = setup();
    const meeting = (Event_Title: string, day: string) =>
      create("Events", {
        Event_Title,
        Start_DateTime: `${day}T10:00:00Z`,
        End_DateTime: `${day}T11:00:00Z`,
        Meeting_Venue__s: "In-office",
      });
    await meeting("Planned", "2026-03-20");
    await meeting("Last month", "2026-02-20");
    expect(firstColumn(await runReady(66))).toEqual(["Planned"]);
    for (const number of [67, 68, 69, 70, 71])
      expect((await runReady(number)).rowCount, String(number)).toBe(0);
  });

  it("measures deals by day, stage and account", async () => {
    const { deal, create, runReady } = setup();
    await deal("today", { Amount: 1, Stage: "Closed Won", Closing_Date: "2026-03-15" });
    await deal("this month", { Amount: 2, Stage: "Closed Won", Closing_Date: "2026-03-31" });
    await deal("before", { Amount: 4, Stage: "Closed Won", Closing_Date: "2026-02-28" });
    await deal("open", { Amount: 8, Stage: "Qualification", Closing_Date: "2026-03-20" });
    await deal("lost", { Amount: 16, Stage: "Closed Lost", Closing_Date: "2026-04-20" });
    const totals = [];
    for (const number of [72, 73, 74, 75, 76, 77, 78, 79, 80, 81])
      totals.push((await runReady(number)).totals[0]);
    expect(totals).toEqual([1, 3, 7, 31, 8, 31, 16, 7, 11, 31]);
    // The account with the most deals leads, whatever they are worth.
    const account = await create("Accounts", { Account_Name: "Busy" });
    for (const name of ["one", "two"])
      await deal(name, { Amount: 0.5, Account_Name: { module: "Accounts", id: account.id } });
    expect((await runReady(57)).groups[0]).toMatchObject({
      key: `Accounts:${account.id}`,
      count: 2,
    });
  });

  it("sends an address of a replaced report to the one that took its place", () => {
    const known = new Set(READY_MADE_REPORTS.map(({ id }) => id));
    expect(known.size).toBe(READY_MADE_REPORTS.length);
    for (let number = 1; number <= 81; number++) {
      const id = `sample-report-${number}`;
      expect(known, id).toContain(currentReportId(id));
      expect(currentReportId(id) === id).toBe(number > 13);
    }
    expect(currentReportId("5b0f")).toBe("5b0f");
  });

  const SPLITS = { revenue: true, overlay: false };
  const switchTeamsOn = async (ctx: OrgContext) => {
    const service = createFixtureRecordService(ctx, { system: true });
    await service.dealTeams?.configure(
      {
        layoutIds: ["Deals:layout:default"],
        roles: [{ name: "Engineer", active: true, revenue: 0, overlay: 0 }],
        ...{ preferred: false, splits: SPLITS },
      },
      0,
    );
  };

  it("answers the stored ones without a gap in both languages", async () => {
    const { ctx, scoped } = setup();
    const backend = createReportBackend();
    for (const org of [ctx, backend.context()]) await switchTeamsOn(org);
    for (const report of READY_MADE_REPORTS) {
      const { id, input } = report;
      for (const catalog of [english, turkish])
        for (const texts of [catalog.readyMade, catalog.descriptions])
          expect((texts as Record<string, string>)[id], id).toBeTruthy();
      if (!isCloneable(report)) continue;
      // The same rules as for a report someone saves, so that a copy can be stored.
      await validateReportDefinition(backend.customization, backend.context(), input);
      expect((await executeReport(scoped, input)).notes, input.name).toEqual([]);
      expect((english.readyMade as Record<string, string>)[id]).toBe(input.name);
    }
  });

  it("names only fields that exist", async () => {
    const { ctx, scoped } = setup();
    await switchTeamsOn(ctx);
    for (const { input } of READY_MADE_REPORTS) {
      for (const { module, field } of reportFieldNames(input)) {
        const known = (await scoped.getModule(module)).fields.map((item) => item.apiName);
        expect(known, input.name).toContain(field);
      }
    }
  });
});

it("shows each amount in its own currency and adds them up in the home currency", async () => {
  const { ctx, deal, scoped, options } = setup();
  const currencies = new CurrencyService(ctx);
  const look = { prefixSymbol: true, decimalPlaces: 2 };
  await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
  await currencies.add({
    isoCode: "USD",
    symbol: "$",
    ...look,
    exchangeRate: 40,
    isActive: true,
  });
  await deal("lira", { Amount: 100 });
  await deal("dollar", { Amount: 10, Currency: "USD" });
  // A new rate is for new records only.
  await currencies.update("USD", { exchangeRate: 50 });
  await deal("later dollar", { Amount: 1, Currency: "USD" });
  const result = await executeReport(
    scoped,
    {
      ...base,
      sort: { field: "Deal_Name", direction: "asc" },
      aggregates: [{ field: "Amount", function: "sum" }],
    },
    options,
  );
  expect(result.rows.map((row) => [row.values[1], row.currencies?.[1]])).toEqual([
    [10, "USD"],
    [1, "USD"],
    [100, "TRY"],
  ]);
  expect(result.totals).toEqual([550]);
  expect(result.currency).toBe("TRY");
  // A number range reads the converted amount too: 10 dollars at 40 are 400.
  const band: ReportCategory = {
    id: randomUUID(),
    name: "Band",
    source: "Amount",
    kind: "number",
    ranges: [
      { name: "Low", start: null, end: 75 },
      { name: "High", start: 75, end: null },
    ],
    defaultName: "Other",
    blankName: null,
  };
  const banded = await executeReport(
    scoped,
    {
      ...base,
      columns: ["Deal_Name", categoryPath(band)],
      categories: [band],
      sort: { field: "Deal_Name", direction: "asc" },
    },
    options,
  );
  expect(banded.rows.map(({ values }) => values)).toEqual([
    ["Report test dollar", "1"],
    ["Report test later dollar", "0"],
    ["Report test lira", "1"],
  ]);
  // The chart needs neither a column nor a summary of the amount for the same conversion.
  const { chart } = await executeReport(
    scoped,
    { ...base, columns: ["Deal_Name"] },
    {
      ...options,
      limit: 0,
      chart: {
        type: "pie",
        measure: { function: "sum", field: "Amount" },
        grouping: { field: "Deal_Name", direction: "asc" },
        order: "value_desc",
        limit: 2,
      },
    },
  );
  expect(chart?.drawing).toMatchObject({ amount: 550, currency: "TRY" });
  expect(chart?.drawing?.points.map((point) => [point.key, point.amount])).toEqual([
    ["Report test dollar", 400],
    ["Report test lira", 100],
  ]);
  expect(chart?.drawing?.rest).toEqual({ groups: 1, count: 1, amount: 50 });
});

it("deduplicates joined records by id in matrix groups, chart rest, drill-down and CSV", async () => {
  const test = setup();
  const account = await test.create("Accounts", { Account_Name: TAG });
  await test.create("Accounts", { Account_Name: `${TAG} empty` });
  const deals = { type: "child", module: "Deals", link: "Account_Name", include: "all" } as const;
  const notes = {
    type: "child",
    module: "Notes",
    link: "Parent_Id",
    include: "all",
    from: relationKey(deals),
  } as const;
  const amount = `${relationKey(deals)}.Amount`;
  const title = `${relationKey(notes)}.Note_Title`;
  const stage = `${relationKey(deals)}.Stage`;
  const unique = recordCountPath("Deals");
  const addDeal = async (name: string, titles: string[], visible = true) => {
    const deal = await test.create(
      "Deals",
      {
        Deal_Name: name,
        Account_Name: { module: "Accounts", id: account.id },
        Closing_Date: "2026-03-01",
        Stage: "Qualification",
        Amount: visible ? 250_000 : 900_000,
      },
      visible,
    );
    for (const title of titles)
      await test.create("Notes", {
        Note_Title: title,
        Note_Content: title,
        Parent_Id: { module: "Deals", id: deal.id },
      });
  };
  await addDeal("One", ["A", "B", "C"]);
  await addDeal("Two", ["C"]);
  await addDeal("Restricted", ["D"], false);
  const input = {
    module: "Accounts",
    columns: ["Account_Name", title],
    criteria: { field: "Account_Name", comparator: "starts_with", value: TAG },
    related: [deals, notes],
    grouping: [
      { field: stage, direction: "asc" },
      { field: title, direction: "asc", axis: "column" },
    ],
    aggregates: [
      { field: amount, function: "sum" },
      { field: amount, function: "average" },
      { field: unique, function: "unique" },
      { field: recordCountPath("Notes"), function: "unique" },
    ],
  } as const;
  const chart = {
    type: "column",
    grouping: { field: title, direction: "asc" },
    measure: { field: amount, function: "sum" },
    order: "group",
    limit: 1,
  } as const;
  const result = await test.run(input, { chart });
  expect(result).toMatchObject({
    rowCount: 5,
    totals: [500_000, 250_000, 2, 4],
    notes: ["repeated"],
  });
  expect(result.groups[0]).toMatchObject({ count: 4, aggregates: [500_000, 250_000, 2, 4] });
  expect(result.matrix?.columns.find(({ key }) => key === "C")?.aggregates).toEqual([
    500_000, 250_000, 2, 2,
  ]);
  expect(result.chart?.drawing).toMatchObject({
    amount: 500_000,
    points: [{ key: "A", count: 1, amount: 250_000 }],
    rest: { count: 4, amount: 500_000 },
  });
  const drill = await test.run(input, {
    chart: {
      ...chart,
      grouping: {
        field: `${relationKey(deals)}.Closing_Date`,
        direction: "asc",
        unit: "calendar_quarter",
      },
      measure: { field: unique, function: "unique" },
    },
    chartGroup: { key: "2026-01-01" },
  });
  expect(drill).toMatchObject({ rowCount: 4, totals: [500_000, 250_000, 2, 4] });
  expect(drill.rows.map((row) => row.uniqueRecords?.[unique])).toEqual([1, 1, 1, 1]);
  expect(result.rows.at(-1)?.uniqueRecords?.[unique]).toBeNull();
  const t = translator("tr");
  const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
  const presenter = createReportPresenter(result, t, createMetadataDisplayAdapter(t, "tr"), format);
  const rows = exportRows(result, presenter, "shown", {
    recordCount: "Count",
    subtotal: "Subtotal",
    total: "Total",
  });
  expect(rows.at(-1)?.cells.slice(-5)).toEqual([5, 500_000, 250_000, 2, 4]);
  expect(await exportFile("Chain", "csv", rows, format).blob.text()).toContain(
    "Benzersiz Satış Fırsatları sayısı",
  );
});

it("computes category values and their configured order in preview and export and omits an unreadable source", async () => {
  const test = setup();
  const categories: ReportCategory[] = [
    {
      id: randomUUID(),
      name: "Value band",
      source: "Amount",
      kind: "number",
      ranges: [
        { name: "Z low", start: null, end: 10 },
        { name: "Middle", start: 10, end: 20 },
        { name: "A high", start: 20, end: null },
      ],
      defaultName: "Other",
      blankName: "Blank",
    },
    {
      id: randomUUID(),
      name: "Stage band",
      source: "Stage",
      kind: "picklist",
      categories: [{ name: "Open", values: ["Qualification", "Retired option"] }],
      defaultName: "Other stage",
      blankName: null,
    },
  ];
  const columns = categories.map(categoryPath);
  await test.deal("one", { Amount: 9 });
  await test.deal("middle", { Amount: 10, Stage: "Needs Analysis" });
  await test.deal("high", { Amount: 20 });
  await test.deal("blank", {});
  const input = {
    columns: ["Deal_Name", ...columns],
    categories,
    grouping: [{ field: columns[0] as string, direction: "asc" }],
  } as const;
  const result = await test.run(input, { preview: true });
  expect(result.groups.map(({ key }) => key)).toEqual(["0", "1", "2", "4"]);
  expect(result.rows.map(({ values }) => values.slice(1))).toEqual([
    ["0", "0"],
    ["1", "1"],
    ["2", "0"],
    ["4", "0"],
  ]);
  const t = translator("en");
  const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
  const presenter = createReportPresenter(result, t, createMetadataDisplayAdapter(t, "en"), format);
  const rows = exportRows(result, presenter, "details", {
    recordCount: "Count",
    subtotal: "Subtotal",
    total: "Total",
  });
  expect(rows.map(({ cells }) => cells.slice(-2))).toEqual([
    ["Value band", "Stage band"],
    ["Z low", "Open"],
    ["Middle", "Other stage"],
    ["A high", "Open"],
    ["Blank", "Open"],
  ]);
  const denied = await test.run(input, {}, without(test.scoped, "Amount"));
  expect(denied.columns.map(({ label }) => label)).toEqual(["Deal Name", "Stage band"]);
  expect(denied.grouping).toEqual([]);
  expect(denied.notes).toContain("hiddenFields");
});

it("rejects invalid category sources, overlapping ranges, oversized names and unsupported uses", async () => {
  const backend = createReportBackend();
  const category = {
    id: randomUUID(),
    kind: "number",
    source: "Amount",
    name: "Price band",
    ranges: [
      { name: "Lower", start: 0, end: 100 },
      { name: "Upper", start: 100, end: null },
    ],
    defaultName: "Other",
    blankName: null,
  } as const;
  const path = categoryPath(category);
  const input = {
    ...base,
    categories: [category],
    columns: [...base.columns, path],
    grouping: [{ field: path, direction: "asc" }],
  };
  const check = (draft: unknown) =>
    validateReportDefinition(backend.customization, backend.context(), draft);
  await expect(check(input)).resolves.toMatchObject({ categories: [category] });
  for (const change of [
    { source: "Deal_Name" },
    { source: "Missing" },
    { name: "x".repeat(101) },
    { ranges: [category.ranges[0], { ...category.ranges[1], start: 99 }] },
    { ranges: [{ name: "Invalid", start: 100, end: 100 }] },
  ]) {
    await expect(check({ ...input, categories: [{ ...category, ...change }] })).rejects.toEqual({
      definitionCode: "validation",
    });
  }
  await expect(
    check({ ...input, grouping: [{ ...input.grouping[0], axis: "column" }] }),
  ).rejects.toEqual({ definitionCode: "validation" });
  await expect(
    check({ ...input, aggregates: [{ field: recordCountPath("Accounts"), function: "unique" }] }),
  ).rejects.toEqual({ definitionCode: "validation" });
});

describe("joined reports", () => {
  const f = (value: string) => ({ field: "Deal_Name", comparator: "starts_with" as const, value });
  const part = (name: string, prefix: string) => ({
    name,
    module: "Deals",
    columns: ["Deal_Name", "Amount"],
    criteria: f(`${TAG} ${prefix}`),
    aggregates: [{ field: "Amount", function: "sum" as const }],
    sort: { field: "Deal_Name", direction: "asc" as const },
  });

  it("reads parts in parallel and aligns the union of groups, with independent subtotals", async () => {
    const { deal, run, scoped } = setup();
    await deal("A 1", { Stage: "Qualification", Amount: 2 });
    await deal("A 2", { Stage: "Qualification", Amount: 5 });
    await deal("B 1", { Stage: "Qualification", Amount: 11 });
    await deal("B 2", { Stage: "Closed Won", Amount: 20 });
    await deal("A private", { Stage: "Closed Won", Amount: 1000 }, false);
    const started: (() => void)[] = [];
    const result = await run(
      {
        columns: [],
        grouping: [{ field: "Stage", direction: "asc" }],
        criteria: null,
        joined: [part("izleme", "A"), part("ikinci", "B")],
      },
      {},
      {
        ...scoped,
        async readAll(module, query) {
          await new Promise<void>((resolve) => {
            started.push(resolve);
            if (started.length === 2) for (const go of started) go();
          });
          return scoped.readAll(module, query);
        },
      },
    );
    expect(started).toHaveLength(2);
    expect(result.rowCount).toBe(3);
    expect(result.joined?.parts.map((entry) => entry?.totals)).toEqual([[7], [31]]);
    expect(
      result.joined?.groups.map((group) => [
        group.value,
        group.count,
        group.parts.map((p) => p?.aggregates),
      ]),
    ).toEqual([
      ["Qualification", 2, [[7], [11]]],
      ["Closed Won", 1, [undefined, [20]]],
    ]);
    const t = translator("tr");
    const presenter = createReportPresenter(
      result,
      t,
      createMetadataDisplayAdapter(t, "tr"),
      DOTTED_DAY_FIRST_FORMAT,
    );
    const words = { recordCount: "Satır Sayısı", subtotal: "Ara Toplam", total: "Genel Toplam" };
    const rows = exportRows(result, presenter, "shown", words).map(({ cells }) => cells);
    expect(rows[0]).toEqual([null, "RAPOR 1 - İZLEME", null, null, "RAPOR 2 - İKİNCİ", null, null]);
    expect(rows[3]).toEqual([null, `${TAG} A 2`, 5, null, null, null, null]);
    expect(rows[4]).toEqual(["Ara Toplam", null, 7, 2, null, 11, 1]);
    expect(rows.at(-1)).toEqual(["Genel Toplam", null, 7, 2, null, 31, 2]);
    expect(rows.flat().join(" ")).not.toContain("private");
    const csv = exportFile(
      "Joined",
      "csv",
      exportRows(result, presenter, "shown", words),
      DOTTED_DAY_FIRST_FORMAT,
    );
    expect((await csv.blob.text()).split("\r\n")[0]).toContain("RAPOR 2 - İKİNCİ");
  });

  it("aligns a covered group by its value without exposing the value or matching by mask position", async () => {
    const backend = createReportBackend();
    const ctx = backend.context();
    await backend
      .records()
      .create("Accounts", { Account_Name: "Combined only first", Phone: "5550101" });
    await backend
      .records()
      .create("Accounts", { Account_Name: "Combined shared", Phone: "5550102" });
    const source = createFixtureRecordService(ctx, {
      access: async () => ({
        ...(await backend.snapshot()),
        masks: new Map([
          [
            "Accounts",
            new Map([["Phone", { type: "phone", style: "full", count: null, open: true }]]),
          ],
        ]),
      }),
    });
    const makePart = (name: string, prefix: string) => ({
      name,
      module: "Accounts",
      columns: ["Account_Name"],
      aggregates: [],
      sort: null,
      criteria: { field: "Account_Name", comparator: "starts_with" as const, value: prefix },
    });
    const result = await executeReport(
      source,
      {
        ...base,
        module: "Accounts",
        columns: [],
        criteria: null,
        grouping: [{ field: "Phone", direction: "asc" }],
        joined: [makePart("First", "Combined"), makePart("Second", "Combined shared")],
      },
      { cover: true },
    );
    expect(result.covered).toBe(true);
    expect(
      result.joined?.groups.map(({ key, parts }) => [
        key,
        ...parts.map((part) => part?.count ?? 0),
      ]),
    ).toEqual([
      ["masked:0", 1, 0],
      ["masked:1", 1, 1],
    ]);
    expect(JSON.stringify(result)).not.toMatch(/555010[12]/);
  });

  it("limits aligned details while keeping group and grand totals for each part", async () => {
    const { deal, run } = setup();
    await deal("A 1", { Amount: 2 });
    await deal("A 2", { Amount: 5 });
    await deal("B 1", { Amount: 11 });
    const input = {
      columns: [],
      grouping: [{ field: "Deal_Name", direction: "desc" as const }],
      criteria: null,
      joined: [part("First", "A"), part("Second", "B")],
    };
    const result = await run(input, { limit: 1 });
    expect(result.joined?.groups.map(({ key, count, shown }) => [key, count, shown])).toEqual([
      [`${TAG} B 1`, 1, 1],
      [`${TAG} A 2`, 1, 0],
      [`${TAG} A 1`, 1, 0],
    ]);
    expect(result.joined?.detailCount).toBe(1);
    expect(result.joined?.parts.map((entry) => entry?.totals)).toEqual([[7], [11]]);
  });

  it("validates a shared primary row group and rejects unsupported part definitions", async () => {
    const { ctx } = setup();
    const { customization } = createReportBackend();
    const first = { ...part("First", "A"), sourceId: "one" };
    const second = { ...part("Second", "B"), sourceId: "two" };
    const joined: ReportInput = {
      ...base,
      columns: [],
      criteria: null,
      grouping: [{ field: "Stage", direction: "asc" }],
      joined: [first, second],
    };
    const validate = (input: unknown) => validateReportDefinition(customization, ctx, input);
    await expect(validate(joined)).resolves.toEqual(joined);
    for (const parts of [
      [first],
      [first, second, second, second],
      [first, { ...second, sourceId: first.sourceId }],
      [first, { ...second, module: "Accounts" }],
      [first, { ...second, grouping: joined.grouping }],
      [first, { ...second, chart: null }],
      [first, { ...second, joined: [first, second] }],
      [first, { ...second, columns: [categoryPath({ id: randomUUID() })] }],
    ]) {
      await expect(validate({ ...joined, joined: parts })).rejects.toMatchObject({
        definitionCode: "validation",
      });
    }
    await expect(validate({ ...joined, grouping: [] })).rejects.toMatchObject({
      definitionCode: "validation",
    });
  });
});
