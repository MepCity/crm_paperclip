import { expect, it } from "vitest";
import { addTestFields, fieldBase, type NewField } from "../customization/test-fields";
import type { RecordData, RecordInput } from "../records/contract";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "../records/fixture";
import type { RecordWriteEvent } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import { changedFields } from "./records";

const calculated = { ...fieldBase, readOnly: true, massUpdate: false };
const formula = (
  apiName: string,
  expression: string,
  dataType: NewField["dataType"] = "double",
): NewField =>
  ({
    ...{ ...calculated, apiName, label: apiName, dataType },
    formula: { expression, blank: "zero" },
  }) as NewField;
const rollup = (apiName: string, format: object): NewField =>
  ({
    ...{ ...calculated, apiName, label: apiName, dataType: "currency" },
    rollup: { module: "Deals", field: "Account_Name", ...format },
  }) as NewField;

let organizations = 0;
function setup() {
  const ctx: OrgContext = {
    ...{ orgId: `changed-${++organizations}`, orgSlug: "changed", orgName: "Changed" },
    ...{ userId: "user-1", role: "admin" },
  };
  const events: RecordWriteEvent[] = [];
  let now = Date.parse("2026-12-22T09:00:00.000Z");
  const records = createFixtureRecordService(ctx, {
    system: true,
    // Time goes on between any two looks at the clock.
    now: () => {
      now += 1000;
      return new Date(now);
    },
    writeObserver: {
      assertEditable: async () => {},
      afterWrite: async (event) => void events.push(event),
    },
  });
  /** The fields each edit of this work changed, by record. */
  const changes = async (module: string, work: () => Promise<unknown>) => {
    events.length = 0;
    await work();
    const { fields } = await records.getModule(module);
    return events
      .filter((event) => event.module === module && event.kind === "edit")
      .map(({ record, previous }) => [
        ...changedFields(fields, previous?.fields ?? {}, record.fields),
      ]);
  };
  return { ctx, records, events, changes, add: addTestFields.bind(null, ctx) };
}
const lead = { Last_Name: "Lead", Company: "Acme", Annual_Revenue: 100 };
const account = (name: string) => ({ Account_Name: name });
const named = (module: string, { id }: RecordData) => ({ module, id });

it("finds a formula changed when its result did, whenever the field was made", async () => {
  const { records, events, changes, add } = setup();
  const old = await records.create("Leads", lead);
  await add("Leads", [
    formula("Double", `\${Annual_Revenue} * 2`),
    formula("More", `\${Double} + 1`),
  ]);
  const late = await records.create("Leads", lead);
  for (const { id } of [old, late]) {
    const update = (input: RecordInput) =>
      changes("Leads", () => records.update("Leads", id, input));
    expect(await update({ Company: "Acme" })).toEqual([[]]);
    expect(await update({ Company: "Acme Ltd" })).toEqual([["Company"]]);
    expect(await update({ Annual_Revenue: 200 })).toEqual([["Annual_Revenue", "Double", "More"]]);
    expect(events[0]?.previous?.fields).toMatchObject({ Double: 200, More: 201 });
    expect(events[0]?.record.fields).toMatchObject({ Double: 400, More: 401 });
    expect(await update({ Annual_Revenue: 200 })).toEqual([[]]);
  }
  const ids = [old.id, late.id];
  const both = (input: RecordInput) =>
    changes("Leads", () => records.massUpdate("Leads", ids, input));
  expect(await both({ Annual_Revenue: 200 })).toEqual([[], []]);
  expect(await both({ Annual_Revenue: 300 })).toEqual([
    ["Annual_Revenue", "Double", "More"],
    ["Annual_Revenue", "Double", "More"],
  ]);
  expect(events[0]?.record.fields).toMatchObject({ Double: 600, More: 601 });
});

it("sees no change in a formula that only the clock moves", async () => {
  const { records, changes, add } = setup();
  const old = await records.create("Leads", lead);
  await add("Leads", [formula("Seen", "Now()", "datetime")]);
  const late = await records.create("Leads", lead);
  for (const { id } of [old, late])
    expect(await changes("Leads", () => records.update("Leads", id, { Company: "B" }))).toEqual([
      ["Company"],
    ]);
  expect(
    await changes("Leads", () =>
      records.massUpdate("Leads", [old.id, late.id], { Annual_Revenue: 7 }),
    ),
  ).toEqual([["Annual_Revenue"], ["Annual_Revenue"]]);
});

it("finds the built-in durations of a deal changed with their dates", async () => {
  const { records, changes } = setup();
  const company = await records.create("Accounts", account("A"));
  const { id } = await records.create("Deals", {
    ...{ Deal_Name: "D", Stage: "Qualification", Closing_Date: "2027-01-31" },
    Account_Name: named("Accounts", company),
  });
  const update = (input: RecordInput) => changes("Deals", () => records.update("Deals", id, input));
  expect(await update({ Next_Step: "Call" })).toEqual([["Next_Step"]]);
  expect((await update({ Closing_Date: "2027-02-28" }))[0]?.sort()).toEqual([
    "Closing_Date",
    "Overall_Sales_Duration",
    "Sales_Cycle_Duration",
  ]);
});

it("finds a roll-up changed only by a write that changed it", async () => {
  const { records, events, changes, add } = setup();
  const [one, two] = [
    await records.create("Accounts", account("A")),
    await records.create("Accounts", account("B")),
  ];
  const deal = (of: RecordData, Amount: number) =>
    records.create("Deals", {
      ...{ Deal_Name: "D", Stage: "Qualification", Closing_Date: "2027-01-31", Amount },
      Account_Name: named("Accounts", of),
    });
  await deal(one, 100);
  await deal(two, 50);
  await add("Accounts", [
    rollup("Sum", { function: "sum", aggregate: "Amount" }),
    formula("Twice", `\${Sum} * 2`),
  ]);
  expect(
    await changes("Accounts", () => records.update("Accounts", one.id, { Phone: "1" })),
  ).toEqual([["Phone"]]);
  // A deal that comes is no edit of its account.
  expect(await changes("Accounts", () => deal(one, 5))).toEqual([]);
  // The one that stays takes the deals of the other.
  expect(
    await changes("Accounts", () =>
      records.merge("Accounts", { masterId: one.id, duplicateIds: [two.id], values: {} }),
    ),
  ).toEqual([["Sum", "Twice"]]);
  expect(events[0]?.previous?.fields).toMatchObject({ Sum: 105, Twice: 210 });
  expect(events[0]?.record.fields).toMatchObject({ Sum: 155, Twice: 310 });
});

it("keeps calculated values out of the field history", async () => {
  const { ctx, records, add } = setup();
  await add("Leads", [formula("Double", `\${Annual_Revenue} * 2`)]);
  const { id } = await records.create("Leads", lead);
  await records.update("Leads", id, { Annual_Revenue: 200 });
  await records.massUpdate("Leads", [id], { Annual_Revenue: 300 });
  const { events } = await createFixtureRecordHistoryService(ctx).list("Leads", id, {
    perPage: 25,
  });
  expect(events.length).toBeGreaterThanOrEqual(3);
  expect(JSON.stringify(events)).not.toContain("Double");
});
