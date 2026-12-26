import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { getAccessSnapshot } from "../access";
import { automationTx } from "../automation/database";
import { Widgets } from "../client-code/widgets";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { engine, realObserver, rules } from "../records/persistence/crash-probe/observers";
import type { RecordWriteEvent } from "../records/write-observer";
import { listMembers } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import type { BlueprintTransition } from "./model";
import { BlueprintRunner } from "./runner";
import { publishTestBlueprint, testDefinition, testSetup, testTransition } from "./testing";

let db: Database;
let repository: RecordStoreRepository;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
      writeObserver: realObserver,
    }),
  );
});
afterEach(() => forgetRecordStoresForTests());
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
});

const members = (ctx: OrgContext) => async () =>
  (await listMembers(ctx)).map(({ userId }) => userId);
const system = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, listMemberIds: members(ctx) });
const runner = new BlueprintRunner({
  system,
  records: (ctx, { access, transition } = {}) =>
    createFixtureRecordService(ctx, {
      access: async () => access ?? getAccessSnapshot(ctx),
      listMemberIds: members(ctx),
      writeObserver: realObserver(ctx),
      ...(transition ? { transition } : {}),
    }),
});
const setup = testSetup();
const start = (ctx: OrgContext, transitions?: BlueprintTransition[]) =>
  publishTestBlueprint(setup, ctx, testDefinition(transitions));
const lead = (ctx: OrgContext, Owner = ctx.userId) =>
  createFixtureRecordService(ctx, {
    system: true,
    listMemberIds: members(ctx),
    writeObserver: realObserver(ctx),
  }).create("Leads", { Last_Name: "Kaya", Company: "Kaya Ltd", Owner });
async function take(ctx: OrgContext, recordId: string, transitionId: string) {
  const status = await runner.status(ctx, "Leads", recordId);
  return runner.take(ctx, {
    module: "Leads",
    recordId,
    blueprintId: status?.blueprintId ?? "",
    version: status?.version ?? 0,
    from: status?.state.value ?? "",
    transitionId,
  });
}
const runs = async (ctx: OrgContext) =>
  (
    await automationTx(ctx.orgId, (tx) =>
      tx.execute(sql`SELECT rule_id, blueprint_id, rule_name, trigger, status, actions
        FROM automation_runs WHERE organization_id = ${ctx.orgId} ORDER BY created_at, id`),
    )
  ).rows;

it("does what follows a transition once, and keeps the record's place over a restart", async () => {
  const { ctx } = await createTestOrganization();
  const blueprint = await start(ctx, [
    testTransition("call", [""], "Contacted", {
      after: [
        { kind: "field_update", field: "City", value: "Bursa" },
        {
          kind: "email",
          recipients: [{ kind: "record_owner" }],
          subject: "Called",
          body: "Hello",
        },
      ],
    }),
    testTransition("qualify", ["Contacted"], "Pre-Qualified"),
  ]);
  const { id } = await lead(ctx);
  await take(ctx, id, "call");
  expect((await system(ctx).get("Leads", id)).fields).toMatchObject({
    Lead_Status: "Contacted",
    City: "Bursa",
  });
  // No mail account is connected, and the log says so.
  expect(await runs(ctx)).toMatchObject([
    {
      rule_id: null,
      blueprint_id: blueprint.id,
      rule_name: "Leads process",
      trigger: "transition",
      status: "not_sent",
      actions: [{ state: "done" }, { state: "not_sent" }],
    },
  ]);

  expect(await rules.blueprintRuns(ctx)).toMatchObject([
    { ruleId: null, ruleName: "Leads process", status: "not_sent" },
  ]);
  expect(await rules.usage(ctx)).toEqual({});

  forgetRecordStoresForTests();
  const status = await runner.status(ctx, "Leads", id);
  expect(status).toMatchObject({
    state: { value: "Contacted" },
    transitions: [{ name: "qualify" }],
  });
  await expect(
    createFixtureRecordService(ctx, { system: true }).update("Leads", id, { Lead_Status: null }),
  ).rejects.toMatchObject({ messageKey: "recordInBlueprint" });
  await take(ctx, id, "qualify");
  expect(await setup.get(ctx, blueprint.id)).toMatchObject({ records: 0 });
});

it("has one run however often the write is delivered", async () => {
  const { ctx } = await createTestOrganization();
  const record = await lead(ctx);
  const event: RecordWriteEvent = {
    eventId: "00000000-0000-4000-8000-000000000001",
    module: "Leads",
    kind: "edit",
    record,
    previous: record,
    label: "Kaya",
    transition: {
      blueprintId: "b",
      blueprintName: "Process",
      name: "Call",
      actions: [{ kind: "add_tags", tags: ["Called"] }],
    },
  };
  await engine.observer(ctx).afterWrite(event);
  await engine.observer(ctx).afterWrite(event);
  expect(await runs(ctx)).toHaveLength(1);
});

it("lets a workflow set the field, which moves the process along", async () => {
  const { ctx } = await createTestOrganization();
  await start(ctx);
  await rules.saveWorkflow(ctx, {
    module: "Leads",
    name: "Mark junk",
    description: "",
    active: true,
    trigger: { kind: "field", match: "any", fields: [{ field: "City" }], repeat: true },
    branches: [
      {
        criteria: null,
        actions: [{ kind: "field_update", field: "Lead_Status", value: "Contacted" }],
        scheduled: [],
      },
    ],
  });
  const { id } = await lead(ctx);
  await createFixtureRecordService(ctx, {
    system: true,
    writeObserver: realObserver(ctx),
  }).update("Leads", id, { City: "Izmir" });
  expect(await runner.status(ctx, "Leads", id)).toMatchObject({ state: { value: "Contacted" } });
});

it("knows members and roles of one organization only", async () => {
  const { ctx } = await createTestOrganization();
  const rep = await addAccessTestMember(ctx);
  const { ctx: elsewhere } = await createTestOrganization();
  await start(ctx);
  const { id } = await lead(ctx, rep.user.id);
  expect(await runner.waiting(rep.ctx)).toMatchObject([{ recordId: id }]);
  // The administrator may take it, but it is not their own work.
  expect(await runner.waiting(ctx)).toEqual([]);
  expect(await runner.waiting(ctx, "all")).toHaveLength(1);
  expect(await runner.waiting(elsewhere, "all")).toEqual([]);
  await expect(runner.status(elsewhere, "Leads", id)).rejects.toMatchObject({ code: "not_found" });
  await expect(take(elsewhere, id, "call")).rejects.toMatchObject({ code: "not_found" });
  await take(rep.ctx, id, "call");
  expect((await system(ctx).get("Leads", id)).fields.Lead_Status).toBe("Contacted");
});

it("keeps a transition widget in use and still validates the transition fields", async () => {
  const { ctx } = await createTestOrganization();
  const widgets = new Widgets({
    module: async () => {},
    origin: () => "https://crm.example.test",
  });
  const widget = await widgets.create(ctx, {
    type: "blueprint",
    name: "Transition summary",
    description: "",
    module: null,
    hosting: "external",
    page: "https://widget.example.test/",
    hosts: [],
  });
  const during = [
    { kind: "widget", id: "summary", widget: widget.id },
    { kind: "field", id: "city", field: "City", required: true, validation: null },
  ] as const;
  const blueprint = await start(ctx, [
    testTransition("call", [""], "Contacted", { during: [...during] }),
  ]);
  await expect(widgets.list(ctx)).resolves.toContainEqual(
    expect.objectContaining({
      id: widget.id,
      usedBy: [`${blueprint.name} · call`],
    }),
  );
  await expect(widgets.remove(ctx, widget.id)).rejects.toMatchObject({ code: "conflict" });
  const record = await lead(ctx);
  await expect(runner.status(ctx, "Leads", record.id)).resolves.toMatchObject({
    transitions: [
      {
        form: [
          during[0],
          expect.objectContaining({ kind: "field", field: "City", required: true }),
        ],
      },
    ],
  });
  await expect(take(ctx, record.id, "call")).rejects.toMatchObject({
    fieldErrors: { City: expect.anything() },
  });
});
