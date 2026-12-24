import { randomUUID } from "node:crypto";
import { type ReportInput, validateReportDefinition } from "@crm/core/definitions";
import { reportFieldNames } from "@crm/core/definitions/report-relations";
import type { OrgContext, RecordInput } from "@crm/core/records";
import { CurrencyService } from "@crm/core/records/currency-service";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it } from "vitest";
import english from "../../../messages/en/reports.json";
import turkish from "../../../messages/tr/reports.json";
import type { ReportResult } from "./port";
import { READY_MADE_REPORTS } from "./ready-made";
import { executeReport, type ReportRunOptions, type ReportSource } from "./record-port";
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
    const report = READY_MADE_REPORTS[number - 1];
    if (!report) throw new Error("Unknown report");
    return executeReport(scoped, { ...report.input, id: report.id }, options, report);
  };
  return { ctx, options, scoped, create, deal, run, runReady };
}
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
  it("fills every column that names a field with that field and marks the others as untracked", async () => {
    const { create, runReady } = setup();
    await create("Campaigns", {
      Campaign_Name: "Spring",
      Num_sent: "2500",
      Expected_Response: "350",
      Budgeted_Cost: 12500,
      Actual_Cost: 9800,
      Start_Date: "2026-03-04",
      Status: "Active",
      Type: "Email",
      Owner: "rep-one",
    });
    for (let number = 1; number <= 6; number++) {
      const result = await runReady(number);
      expect(result.rowCount, result.name).toBe(1);
      const row = result.rows[0]?.values ?? [];
      for (const [index, column] of result.columns.entries()) {
        const { field } = column;
        if (!field) expect(row[index], column.label).toBeNull();
        else if (field.apiName === "Num_sent") expect(Number(row[index])).toBe(2500);
        else expect(["Campaign_Name", "Start_Date"]).toContain(field.apiName);
      }
      // Costs and expected answers are no message statistics.
      expect(JSON.stringify(result)).not.toMatch(/12500|9800|"350"/);
      expect(result.notes).toEqual(["untracked"]);
      expect(result.totals).toEqual([2500]);
    }
    expect((await runReady(1)).groups.map((group) => group.key)).toEqual(["2026-03-02"]);
    expect(await runReady(7)).toMatchObject({ rowCount: 0, notes: ["untracked"] });
  });

  it("separates upcoming, completed, lead and account meetings", async () => {
    const { create, runReady } = setup();
    const lead = await create("Leads", { Last_Name: "Lead", Company: "Co" });
    const account = await create("Accounts", { Account_Name: "Account" });
    const meeting = (Event_Title: string, day: string, input: RecordInput = {}) =>
      create("Events", {
        Event_Title,
        Start_DateTime: `2026-03-${day}T10:00:00Z`,
        End_DateTime: `2026-03-${day}T11:00:00Z`,
        Meeting_Venue__s: "In-office",
        ...input,
      });
    await meeting("Past", "10", { Who_Id: { module: "Leads", id: lead.id } });
    await meeting("Next", "20", { What_Id: { module: "Accounts", id: account.id } });
    const names = async (number: number) => firstColumn(await runReady(number));
    expect(await names(8)).toEqual(["Past", "Next"]);
    expect(await names(9)).toEqual(["Next"]);
    expect(await names(11)).toEqual(["Past"]);
    expect(await names(12)).toEqual(["Past"]);
    expect(await names(13)).toEqual(["Next"]);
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
    for (const { id, input, untracked, keep } of READY_MADE_REPORTS.slice(13)) {
      expect(keep, id).toBeUndefined();
      expect(untracked, id).toEqual([]);
      // The same rules as for a report someone saves, so that a copy can be stored.
      await validateReportDefinition(backend.customization, backend.context(), input);
      expect((await executeReport(scoped, input)).notes, input.name).toEqual([]);
      for (const catalog of [english, turkish])
        expect((catalog.readyMade as Record<string, string>)[id], id).toBeTruthy();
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
