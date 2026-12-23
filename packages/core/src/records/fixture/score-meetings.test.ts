// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
import { afterEach, describe, expect, it, vi } from "vitest";
import { standardPermissions } from "../../access";
import type { AccessData } from "../../access/types";
import { performerOf } from "../../blueprints/people";
import { BlueprintRunner } from "../../blueprints/runner";
import {
  publishTestBlueprint,
  testDefinition,
  testOrg,
  testRecords,
  testSetup,
  testTransition,
} from "../../blueprints/testing";
import { addTestFields, fieldBase, type NewField } from "../../customization/test-fields";
import type { FieldDefinition } from "../contract";
import type { RollupFormat } from "../rollup";
import type { RecordWriteEvent } from "../write-observer";
import { createFixtureRecordService } from "./index";
import { loadedStore } from "./open-store";
import { PipelineService } from "./pipeline-service";
import { ScoringService } from "./scoring-service";
import { ThresholdService } from "./threshold-service";

const calculated = (apiName: string, dataType: FieldDefinition["dataType"]) => ({
  ...{ ...fieldBase, readOnly: true, massUpdate: false, apiName, label: apiName, dataType },
});
const formula = (apiName: string, expression: string) =>
  ({
    ...calculated(apiName, "double"),
    formula: { expression, blank: "empty" },
  }) as NewField;
const rollup = (
  apiName: string,
  dataType: FieldDefinition["dataType"],
  format: Pick<RollupFormat, "function"> & Partial<RollupFormat>,
) =>
  ({
    ...calculated(apiName, dataType),
    rollup: { module: "Contacts", field: "Account_Name", ...format },
  }) as NewField;
const when = (field: string, comparator: string, value: unknown) => ({
  rows: [{ field, comparator, value }],
  pattern: "1",
});
const rule = (
  module: string,
  criteria: ReturnType<typeof when>,
  points = 20,
  name = `${module} ${points}`,
) => ({
  ...{ name, description: "", module, active: true, signalRules: [] },
  fieldRules: [{ id: "a", criteria, points }],
});
const administrator = (orgId: string): AccessData => ({
  ...{ orgId, userId: "admin", version: 1, fieldRows: [], groupMembers: [], rules: [] },
  profile: { id: "p", kind: "administrator", permissions: standardPermissions() },
  roles: [{ id: "top", name: "Top", parentRoleId: null, shareWithPeers: false }],
  members: [{ userId: "admin", roleId: "top", profileId: "p" }],
  defaults: [],
});
const calendar = { timeZone: "UTC", weekStartsOn: 1 };
const people = async () => ["admin", "ann", "dora"];

function setup() {
  const ctx = testOrg("admin");
  return {
    ctx,
    records: createFixtureRecordService(ctx, { system: true, listMemberIds: people }),
    scoring: new ScoringService(ctx),
    thresholds: new ThresholdService(ctx, {
      listMemberIds: people,
      calendar: async () => calendar,
    }),
  };
}
const threshold = (more = {}) => ({
  ...{ module: "Leads", active: true, period: "day", users: [{ userId: "ann", max: 1 }] },
  ...{ backlog: null, defaultAssigneeId: "dora", exemption: null, redistribution: null },
  applyTo: { workflow: true, api: true },
  ...more,
});
const lead = (more = {}) => ({ Last_Name: "Kaya", Company: "Steel Co", ...more });

afterEach(() => vi.restoreAllMocks());

describe("scores beside formulas and rollups", () => {
  it("gives a formula the score of the moment in every answer", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Leads", when("Company", "contains", "Steel")));
    await addTestFields(ctx, "Leads", [formula("Double", "${Score} * 2")]);
    const both = { Score: 20, Double: 40 };
    const created = await records.create("Leads", lead());
    expect(created.fields).toMatchObject(both);
    expect((await records.get("Leads", created.id)).fields).toMatchObject(both);
    const other = await records.create("Leads", lead({ Company: "Wood" }));
    expect(other.fields).toMatchObject({ Score: 0, Double: 0 });
    const { records: rows } = await records.list("Leads", {
      viewId: (await records.listViews("Leads"))[0]?.id ?? "",
      page: 1,
      perPage: 10,
      filters: { field: "Double", comparator: "greater_than", value: 30 },
    });
    expect(rows.map(({ id, fields }) => [id, fields.Double])).toEqual([[created.id, 40]]);
    const updated = await records.update("Leads", other.id, { Company: "Steel" });
    expect(updated.fields).toMatchObject(both);
    await records.update("Leads", created.id, { Company: "Wood" });
    const merged = await records.merge("Leads", {
      ...{ masterId: created.id, duplicateIds: [other.id], values: {} },
      sources: { Company: other.id },
    });
    expect(merged.fields).toMatchObject(both);
    for (const { fields } of [merged, updated])
      expect(Object.keys(fields).filter((name) => name.startsWith("$"))).toEqual([]);
  });

  it("sums up the scores of the related records", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Contacts", when("Title", "equal", "Boss")));
    await addTestFields(ctx, "Accounts", [
      rollup("Heat", "double", { function: "sum", aggregate: "Score" }),
      rollup("Hot", "integer", {
        function: "count",
        criteria: { field: "Score", comparator: "greater_than", value: 10 },
      }),
      formula("Warmth", "${Heat} + 1"),
    ]);
    const account = await records.create("Accounts", { Account_Name: "A" });
    const contact = (Title: string) =>
      records.create("Contacts", {
        ...{ Last_Name: "K", Title },
        Account_Name: { module: "Accounts", id: account.id },
      } as never);
    const [first] = [await contact("Boss"), await contact("Boss"), await contact("Clerk")];
    const shown = async () => (await records.get("Accounts", account.id)).fields;
    expect(await shown()).toMatchObject({ Heat: 40, Hot: 2, Warmth: 41 });
    await records.update("Contacts", first.id, { Title: "Clerk" });
    expect(await shown()).toMatchObject({ Heat: 20, Hot: 1, Warmth: 21 });
  });

  it("follows a new probability of the stage", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Deals", when("Probability", "greater_than", 50)));
    const account = await records.create("Accounts", { Account_Name: "A" });
    const { id } = await records.create("Deals", {
      ...{ Deal_Name: "D", Stage: "Qualification", Closing_Date: "2026-12-31" },
      Account_Name: { module: "Accounts", id: account.id },
    } as never);
    const score = async () => (await records.get("Deals", id)).fields.Score;
    expect(await score()).toBe(0);
    const pipelines = new PipelineService(ctx);
    const { revision, stages } = await pipelines.read();
    await pipelines.saveStages(
      revision,
      stages.map(({ deals: _, ...stage }) =>
        stage.value === "Qualification" ? { ...stage, probability: 80 } : stage,
      ),
    );
    expect(await score()).toBe(20);
  });

  it("refuses rules on values that change without the record", async () => {
    const { ctx, scoring, thresholds } = setup();
    await scoring.save(rule("Accounts", when("Account_Name", "is_not_empty", null)));
    await scoring.save(rule("Leads", when("Company", "is_not_empty", null)));
    await addTestFields(ctx, "Leads", [formula("Double", "${Annual_Revenue} * 2")]);
    await addTestFields(ctx, "Accounts", [rollup("People", "integer", { function: "count" })]);
    for (const [module, field] of [
      ["Leads", "Double"],
      ["Leads", "Score"],
      ["Accounts", "People"],
    ] as const)
      await expect(
        scoring.save(rule(module, when(field, "greater_than", 1), 5)),
      ).rejects.toMatchObject({
        fieldErrors: { "fieldRules.0.criteria": [expect.stringContaining("cannot give points")] },
      });
    const criteria = when("Double", "greater_than", 1);
    await expect(
      thresholds.save(
        threshold({ exemption: criteria, backlog: { ageDays: 1, max: 1, criteria } }),
      ),
    ).rejects.toMatchObject({
      fieldErrors: {
        exemption: [expect.stringContaining("cannot be used here")],
        "backlog.criteria": [expect.stringContaining("cannot be used here")],
      },
    });
  });
});

describe("conditions on the fiscal year", () => {
  it("follow the year of the organization in rollups", async () => {
    const ctx = {
      ...testOrg("admin"),
      fiscalYear: { kind: "standard", startMonth: 4, yearName: "start" } as const,
    };
    const records = testRecords(ctx, { now: () => new Date("2026-12-23T09:00:00.000Z") });
    const criteria = {
      ...{ field: "Due", comparator: "equal" },
      value: { token: "PERIOD", name: "CURRENT_FY" },
    };
    await addTestFields(ctx, "Contacts", [
      { ...fieldBase, apiName: "Due", label: "Due", dataType: "date" },
    ]);
    await addTestFields(ctx, "Accounts", [
      rollup("Dues", "integer", { function: "count", criteria } as never),
    ]);
    const account = await records.create("Accounts", { Account_Name: "A" });
    // Inside the fiscal year that ends in March, and inside the calendar year only.
    for (const Due of ["2027-02-01", "2026-02-01", "2026-03-01"])
      await records.create("Contacts", {
        ...{ Last_Name: "K", Due, Account_Name: { module: "Accounts", id: account.id } },
      } as never);
    expect((await records.get("Accounts", account.id)).fields.Dues).toBe(1);
  });
});

describe("a record that is only planned", () => {
  it("has its defaults, numbers, formulas and scores, and is not stored", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Leads", when("Company", "contains", "Steel")));
    await addTestFields(ctx, "Leads", [
      { ...fieldBase, apiName: "Size", label: "Size", dataType: "integer", defaultValue: 9 },
      {
        ...{ ...fieldBase, apiName: "No", label: "No", dataType: "autonumber", readOnly: true },
        autoNumber: { prefix: "L-", start: 1, suffix: "" },
      },
      formula("Double", "${Size} * 2"),
    ]);
    const before = [...(loadedStore(ctx.orgId)?.modules.get("Leads")?.records.keys() ?? [])];
    const planned = { Size: 9, No: "L-1", Double: 18, Score: 20 };
    expect((await records.preview("Leads", lead())).fields).toMatchObject(planned);
    expect([...(loadedStore(ctx.orgId)?.modules.get("Leads")?.records.keys() ?? [])]).toEqual(
      before,
    );
    expect((await records.create("Leads", lead())).fields).toMatchObject(planned);
  });
});

describe("scores and thresholds beside blueprints", () => {
  it("asks a blueprint's conditions about the score of the same write", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Leads", when("Company", "contains", "Steel")));
    await publishTestBlueprint(
      testSetup(),
      ctx,
      testDefinition(undefined, { criteria: when("Score", "greater_than", 10) } as never),
    );
    const members = () => [...(loadedStore(ctx.orgId)?.blueprintRecords.keys() ?? [])];
    await records.create("Leads", lead({ Company: "Wood" }));
    expect(members()).toEqual([]);
    const { id } = await records.create("Leads", lead());
    expect(members()).toEqual([`Leads:${id}`]);
  });

  it("scores a transition and tells observers of both", async () => {
    const { ctx, records, scoring } = setup();
    await scoring.save(rule("Leads", when("Lead_Status", "equal", "Contacted")));
    await publishTestBlueprint(testSetup(), ctx);
    const events: RecordWriteEvent[] = [];
    const { id } = await records.create("Leads", lead());
    const runner = new BlueprintRunner({
      now: () => new Date(),
      performer: async () => performerOf(administrator(ctx.orgId)),
      system: (at) => testRecords(at),
      records: (at, options) =>
        testRecords(at, {
          ...(options?.transition ? { transition: options.transition } : {}),
          writeObserver: {
            assertEditable: async () => {},
            afterWrite: async (event) => void events.push(event),
          },
        }),
    });
    const status = await runner.status(ctx, "Leads", id);
    await runner.take(ctx, {
      ...{ module: "Leads", recordId: id, from: "", transitionId: "call" },
      blueprintId: status?.blueprintId ?? "",
      version: status?.version ?? 0,
    });
    expect((await records.get("Leads", id)).fields).toMatchObject({
      ...{ Lead_Status: "Contacted", Score: 20 },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      transition: { name: "call" },
      record: { fields: { Score: 20 } },
      previous: { fields: { Score: 0 } },
    });
  });

  it.each(["history", "submit"])("undoes both with the write when the %s fails", async (at) => {
    const { ctx, records, thresholds } = setup();
    await thresholds.save(threshold());
    await publishTestBlueprint(
      testSetup(),
      ctx,
      testDefinition([testTransition("call", [""], "Contacted")]),
    );
    const store = loadedStore(ctx.orgId);
    const [tallies, members] = [store?.tallies, store?.blueprintRecords];
    const fail = () => {
      throw new Error("refused");
    };
    const failing = createFixtureRecordService(ctx, {
      ...{ system: true, listMemberIds: people },
      ...(at === "history"
        ? { beforeHistoryAppend: fail }
        : {
            writeObserver: {
              assertEditable: async () => {},
              submit: async () => fail(),
              afterWrite: async () => {},
            },
          }),
    });
    await expect(failing.create("Leads", lead({ Owner: "ann" }))).rejects.toThrow("refused");
    expect(store?.tallies).toEqual(tallies);
    expect(store?.blueprintRecords).toEqual(members);
    const { id } = await records.create("Leads", lead({ Owner: "ann" }));
    expect([...(store?.blueprintRecords.keys() ?? [])]).toEqual([`Leads:${id}`]);
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({
      ...{ assigned: 1, allow: false },
    });
  });
});
