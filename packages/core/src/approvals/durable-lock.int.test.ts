import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordLockedForApprovalError, ValidationError } from "../errors";
import {
  createFixtureRecordService,
  createFixtureRecycleBinService,
  openRecordStore,
} from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { type RecordWriteObserver, WriteObserverFailure } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { ApprovalService } from "./service";

const approvals = new ApprovalService({
  systemRecords: (ctx) => createFixtureRecordService(ctx, { system: true }),
});
let db: Database;
let repository: RecordStoreRepository;
/** Replaced by a test to make the database fail. */
let commit: RecordStoreRepository["commit"];

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => ({ ...repository, commit: (...args) => commit(...args) }),
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
      writeObserver: (ctx) => approvals.writeObserver(ctx),
    }),
  );
});
beforeEach(() => {
  commit = repository.commit;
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
  return { admin, submitter, approver, records, observer, lead, queue };
}

describe("approval locks on stored records", () => {
  it("hold after a restart and end with the decision", async () => {
    const s = await setup();
    const edit = () => s.records(s.submitter).update("Leads", s.lead.id, { Company: "Changed" });
    forgetRecordStoresForTests();
    await expect(edit()).rejects.toBeInstanceOf(RecordLockedForApprovalError);
    const [request] = await s.queue();
    await approvals.decide(s.approver, request?.id ?? "", "approve");
    forgetRecordStoresForTests();
    expect((await edit()).fields.Company).toBe("Changed");
  });

  it("are found by the present owner of their record", async () => {
    const s = await setup();
    const owned = async (owner: string) =>
      (await approvals.listQueue(s.approver, { type: "approval", owner })).items.length;
    expect(await owned(s.submitter.userId)).toBe(1);
    expect(await owned(s.admin.userId)).toBe(0);
    await s.records(s.admin).update("Leads", s.lead.id, { Owner: s.admin.userId });
    expect(await owned(s.submitter.userId)).toBe(0);
    expect(await owned(s.admin.userId)).toBe(1);
    await expect(owned("someone")).rejects.toBeInstanceOf(ValidationError);
  });

  const bin = (s: Awaited<ReturnType<typeof setup>>) =>
    createFixtureRecycleBinService(s.admin, {
      system: true,
      listMemberIds: async () => [s.admin.userId, s.submitter.userId],
      writeObserver: s.observer(s.admin),
    });
  const restore = async (s: Awaited<ReturnType<typeof setup>>) => {
    const [entry] = (await bin(s).list()).entries;
    await bin(s).restore([entry?.id ?? ""]);
  };
  const expectLocked = (s: Awaited<ReturnType<typeof setup>>) =>
    expect(
      s.records(s.submitter).update("Leads", s.lead.id, { Company: "Changed" }),
    ).rejects.toBeInstanceOf(RecordLockedForApprovalError);

  it("close with a delete and return with a restore, each across a restart", async () => {
    const s = await setup();
    await s.records(s.admin).delete("Leads", [s.lead.id]);
    forgetRecordStoresForTests();
    expect(await s.queue()).toEqual([]);
    await restore(s);
    forgetRecordStoresForTests();
    expect(await s.queue()).toHaveLength(1);
    await expectLocked(s);
  });

  it("keep the stored record when its request cannot be closed", async () => {
    const s = await setup();
    const refusing: RecordWriteObserver = {
      ...s.observer(s.admin),
      submit: async () => {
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

  it("return although the process ends between the restore and its request", async () => {
    const s = await setup();
    await s.records(s.admin).delete("Leads", [s.lead.id]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = vi
      .spyOn(approvals, "submitWrites")
      .mockRejectedValue(new WriteObserverFailure("database unavailable"));
    // The restore itself is stored; undoing it fails like the request did.
    let commits = 0;
    commit = async (...args) => {
      commits += 1;
      if (commits > 1) throw new Error("connection lost");
      return repository.commit(...args);
    };
    await expect(restore(s)).rejects.toBeInstanceOf(RecordLockedForApprovalError);
    forgetRecordStoresForTests();
    commit = repository.commit;
    await expectLocked(s);
    expect(await s.queue()).toEqual([]);
    down.mockRestore();
    forgetRecordStoresForTests();
    await openRecordStore(s.admin);
    expect(await s.queue()).toHaveLength(1);
    await expectLocked(s);
    log.mockRestore();
  });
});
