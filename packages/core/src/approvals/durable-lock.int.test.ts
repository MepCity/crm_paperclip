import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RecordLockedForApprovalError } from "../errors";
import { createFixtureRecordService, createFixtureRecycleBinService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { type RecordWriteObserver, WriteObserverFailure } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { ApprovalService } from "./service";

let db: Database;

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query("alter role crm_app password 'test-runtime'");
  await admin.end();
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const submitter = (await addTestMember(admin, "member")).ctx;
  const approver = (await addTestMember(admin, "member")).ctx;
  const approvals = new ApprovalService({
    systemRecords: (ctx) => createFixtureRecordService(ctx, { system: true }),
  });
  const records = (ctx: OrgContext, writeObserver: RecordWriteObserver = observer(ctx)) =>
    createFixtureRecordService(ctx, { system: true, writeObserver });
  const observer = (ctx: OrgContext) => approvals.writeObserver(ctx);
  const process = await approvals.processes.create(admin, "approval", {
    name: "Every lead",
    module: "Leads",
    trigger: "create",
    steps: [{ name: "Step", rule: "any", approvers: { kind: "users", refs: [approver.userId] } }],
  });
  await approvals.processes.update(admin, "approval", process.id, { active: true });
  const lead = await records(submitter).create("Leads", { Last_Name: "Pending", Company: "Acme" });
  const queue = async () => (await approvals.listQueue(approver, { type: "approval" })).items;
  return { admin, submitter, approver, approvals, records, observer, lead, queue };
}

describe("approval locks on stored records", () => {
  it("hold after a restart and end with the decision", async () => {
    const s = await setup();
    const edit = () => s.records(s.submitter).update("Leads", s.lead.id, { Company: "Changed" });
    forgetRecordStoresForTests();
    await expect(edit()).rejects.toBeInstanceOf(RecordLockedForApprovalError);
    const [request] = await s.queue();
    await s.approvals.decide(s.approver, request?.id ?? "", "approve");
    forgetRecordStoresForTests();
    expect((await edit()).fields.Company).toBe("Changed");
  });

  it("close with a delete and return with a restore, each across a restart", async () => {
    const s = await setup();
    await s.records(s.admin).delete("Leads", [s.lead.id]);
    forgetRecordStoresForTests();
    expect(await s.queue()).toEqual([]);
    const bin = createFixtureRecycleBinService(s.admin, {
      system: true,
      listMemberIds: async () => [s.admin.userId, s.submitter.userId],
      writeObserver: s.observer(s.admin),
    });
    const [entry] = (await bin.list()).entries;
    await bin.restore([entry?.id ?? ""]);
    forgetRecordStoresForTests();
    expect(await s.queue()).toHaveLength(1);
    await expect(
      s.records(s.submitter).update("Leads", s.lead.id, { Company: "Changed" }),
    ).rejects.toBeInstanceOf(RecordLockedForApprovalError);
  });

  it("keeps the stored record when its request cannot be closed", async () => {
    const s = await setup();
    const refusing: RecordWriteObserver = {
      ...s.observer(s.admin),
      afterDelete: async () => {
        throw new WriteObserverFailure("database unavailable");
      },
    };
    await expect(s.records(s.admin, refusing).delete("Leads", [s.lead.id])).rejects.toBeInstanceOf(
      WriteObserverFailure,
    );
    forgetRecordStoresForTests();
    expect((await s.records(s.admin).get("Leads", s.lead.id)).id).toBe(s.lead.id);
    expect(await s.queue()).toHaveLength(1);
  });
});
