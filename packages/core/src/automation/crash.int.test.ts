import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService, openRecordStore } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import {
  createRecordPersistence,
  installRecordPersistence,
  recoverPendingWrites,
} from "../records/persistence";
import {
  approvals,
  clock,
  engine,
  realObserver,
  rules,
} from "../records/persistence/crash-probe/observers";
import type { CrashPoint, WriterInput } from "../records/persistence/crash-probe/writer";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { automationTx } from "./database";
import type { RuleAction, WorkflowRuleInput } from "./model";
import { runDueRules } from "./testing";

let db: Database;
let appUrl: string;
let repository: RecordStoreRepository;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  appUrl = url.toString();
  db = createDb(appUrl);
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
afterEach(() => {
  forgetRecordStoresForTests();
  clock.now = () => new Date();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
});

const service = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { writeObserver: realObserver(ctx) });
const rows = async (ctx: OrgContext, query: ReturnType<typeof sql>) =>
  (await automationTx(ctx.orgId, (tx) => tx.execute(query))).rows;
const stored = (ctx: OrgContext, module: string) =>
  rows(
    ctx,
    sql`SELECT entry_key AS id, data->'fields' AS fields FROM record_store_entries
      WHERE organization_id = ${ctx.orgId} AND kind = 'record' AND module = ${module} ORDER BY entry_key`,
  ) as Promise<{ id: string; fields: Record<string, unknown> }[]>;
const pending = async (ctx: OrgContext) =>
  (
    await rows(
      ctx,
      sql`SELECT 1 FROM record_store_entries WHERE organization_id = ${ctx.orgId} AND kind = 'event'`,
    )
  ).length;
const requests = (ctx: OrgContext) =>
  rows(
    ctx,
    sql`SELECT status, submitter_user_id AS submitter FROM approval_requests
      WHERE organization_id = ${ctx.orgId} ORDER BY submitted_at, id`,
  );

const update = (field: string, value: string): RuleAction => ({
  kind: "field_update",
  field,
  value,
});
const task = (subject: string): RuleAction => ({
  kind: "create_task",
  subject,
  dueInDays: null,
  priority: null,
  status: null,
  ownerId: null,
  description: "",
});
const rule = (
  name: string,
  trigger: WorkflowRuleInput["trigger"],
  ...actions: RuleAction[]
): WorkflowRuleInput => ({
  module: "Leads",
  name,
  description: "",
  active: true,
  trigger,
  branches: [{ criteria: null, actions, scheduled: [] }],
});
const changed = (field: string): WorkflowRuleInput["trigger"] => ({
  kind: "field",
  match: "any",
  fields: [{ field }],
  repeat: true,
});

/** A second server process that is killed at `crash`. */
async function killed(input: Omit<WriterInput, "url"> & { crash: CrashPoint }) {
  const child: ChildProcess = spawn(
    process.execPath,
    [
      createRequire(import.meta.url).resolve("tsx/cli"),
      fileURLToPath(new URL("../records/persistence/crash-probe/writer.ts", import.meta.url)),
      JSON.stringify({ ...input, url: appUrl }),
    ],
    { env: process.env, stdio: ["pipe", "pipe", "inherit"] },
  );
  if (!child.stdout) throw new Error("The writer has no output.");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ended = once(child, "exit");
  expect((await lines.next()).value).toBe("ready");
  child.stdin?.write("go\n");
  expect((await lines.next()).done).toBe(true);
  await ended;
}

/** What the next server does: deliver stored events, then its clock finds unfinished runs. */
async function restart(ctx: OrgContext) {
  forgetRecordStoresForTests();
  await recoverPendingWrites({
    repository: async () => repository,
    organizations: async () => [ctx.orgId],
  });
  await vi.waitFor(async () => expect(await pending(ctx)).toBe(0), 10_000);
  clock.now = () => new Date(Date.now() + 10 * 60_000);
  await runDueRules(engine, ctx.orgId, clock.now());
}

describe("rules of a killed process", () => {
  it.each<CrashPoint>(["record-stored", "rule-started", "rule-change-stored", "observers-done"])(
    "run exactly once after a kill at %s",
    async (crash) => {
      const { ctx } = await createTestOrganization();
      const first = await rules.saveWorkflow(
        ctx,
        rule(
          "First",
          { kind: "record", on: "create", repeat: true },
          update("City", "by rule"),
          task("first"),
        ),
      );
      const second = await rules.saveWorkflow(ctx, rule("Second", changed("City"), task("second")));
      await openRecordStore(ctx);
      await killed({ ctx, names: ["Survivor"], crash });
      expect(await pending(ctx)).toBeGreaterThan(0);

      await restart(ctx);
      const once = async () => {
        expect(await stored(ctx, "Leads")).toMatchObject([
          { fields: { Last_Name: "Survivor", City: "by rule" } },
        ]);
        expect((await stored(ctx, "Tasks")).map(({ fields }) => fields.Subject).sort()).toEqual([
          "first",
          "second",
        ]);
        for (const { id } of [first, second])
          expect(await rules.runs(ctx, id)).toMatchObject([{ status: "done" }]);
      };
      await once();
      await restart(ctx);
      await once();
    },
    60_000,
  );

  it("does not let a rule restart from its own change that is delivered after the kill", async () => {
    const { ctx } = await createTestOrganization();
    const saved = await rules.saveWorkflow(
      ctx,
      rule(
        "Self",
        { kind: "record", on: "create_or_edit", repeat: true },
        update("City", "by rule"),
      ),
    );
    await openRecordStore(ctx);
    await killed({ ctx, names: ["Survivor"], crash: "rule-change-stored" });
    await restart(ctx);
    expect(await rules.runs(ctx, saved.id)).toMatchObject([{ status: "done" }]);
  }, 60_000);

  it("still know the record a killed process deleted", async () => {
    const { ctx } = await createTestOrganization();
    const lead = await service(ctx).create("Leads", { Last_Name: "Leaving", Company: "Mep" });
    const saved = await rules.saveWorkflow(
      ctx,
      rule("Gone", { kind: "record", on: "delete", repeat: true }, task("Bye ${Last_Name}")),
    );
    await killed({ ctx, names: [], remove: lead.id, crash: "record-deleted" });
    await restart(ctx);
    expect(await rules.runs(ctx, saved.id)).toMatchObject([{ status: "done", recordId: lead.id }]);
    expect((await stored(ctx, "Tasks")).map(({ fields }) => fields.Subject)).toEqual([
      "Bye Leaving",
    ]);
  }, 60_000);
});

describe("rules and approvals on stored records", () => {
  async function process(ctx: OrgContext, extra: object) {
    const approver = await addTestMember(ctx, "member");
    const created = await approvals.processes.create(ctx, "approval", {
      name: "Check",
      module: "Leads",
      trigger: "create_or_edit",
      steps: [
        { name: "Step", approvers: { kind: "users", refs: [approver.user.id] }, rule: "any" },
      ],
      ...extra,
    } as never);
    await approvals.processes.update(ctx, "approval", created.id, { active: true });
    const approve = async () => {
      const { items } = await approvals.listQueue(approver.ctx, { type: "approval" });
      expect(items).toHaveLength(1);
      await approvals.decide(approver.ctx, items[0]?.id ?? "", "approve");
    };
    return { approve };
  }
  const city = (value: string) => ({
    criteria: { kind: "criteria", criteria: { field: "City", comparator: "equal", value } },
  });

  it("submits a change a rule made once, and refuses rules while it waits", async () => {
    const { ctx } = await createTestOrganization();
    await process(ctx, city("by rule"));
    await rules.saveWorkflow(
      ctx,
      rule("Raise", { kind: "record", on: "create", repeat: true }, update("City", "by rule")),
    );
    const late = await rules.saveWorkflow(
      ctx,
      rule("Late", changed("City"), update("Description", "never"), {
        kind: "add_tags",
        tags: ["No"],
      }),
    );
    const { id } = await service(ctx).create("Leads", { Last_Name: "A", Company: "Mep" });
    expect(await requests(ctx)).toEqual([{ status: "pending", submitter: ctx.userId }]);
    expect(await rules.runs(ctx, late.id)).toMatchObject([
      {
        status: "failed",
        actions: [
          { state: "failed", reason: "approval_lock" },
          { state: "failed", reason: "approval_lock" },
        ],
      },
    ]);
    expect((await service(ctx).get("Leads", id)).fields).toMatchObject({
      City: "by rule",
      Description: null,
    });
  });

  it("starts rules from the update of a decision, without asking for the same approval again", async () => {
    const { ctx } = await createTestOrganization();
    const { approve } = await process(ctx, {
      ...city("Bursa"),
      onApprove: [{ kind: "field_update", field: "Street", value: "Approved" }],
    });
    const other = await process(ctx, {
      name: "Other",
      criteria: {
        kind: "criteria",
        criteria: { field: "Description", comparator: "equal", value: "after approval" },
      },
    });
    const saved = await rules.saveWorkflow(
      ctx,
      rule("After approval", changed("Street"), update("Zip_Code", "34000")),
    );
    const { id } = await service(ctx).create("Leads", {
      Last_Name: "B",
      Company: "Mep",
      City: "Bursa",
    });
    await approve();
    // The record still meets the criterion, but nobody edited it.
    expect(await requests(ctx)).toMatchObject([{ status: "approved" }]);
    expect(await rules.runs(ctx, saved.id)).toMatchObject([
      { status: "done", actions: [{ state: "done" }] },
    ]);
    expect((await service(ctx).get("Leads", id)).fields).toMatchObject({
      Street: "Approved",
      Zip_Code: "34000",
    });
    expect(await pending(ctx)).toBe(0);

    // A process that did not decide yet is still asked.
    await rules.saveWorkflow(ctx, {
      ...rule("Second approval", changed("Street"), update("Description", "after approval")),
    });
    await service(ctx).create("Leads", { Last_Name: "C", Company: "Mep", City: "Bursa" });
    await approve();
    expect((await requests(ctx)).map(({ status }) => status)).toEqual([
      "approved",
      "approved",
      "pending",
    ]);
    await other.approve();
  });
});
