import type { OrgContext } from "@crm/core";
import { PostgresJobQueue } from "@crm/core/jobs";
import { validatePortalModules } from "@crm/core/portals";
import { addAccessTestMember, createTestOrganization, runDueJobs } from "@crm/core/testing";
import { expect, it, vi } from "vitest";
import { jobCatalog } from "@/server/automation/queue";
import { jobHandlers } from "@/server/automation/runtime";
import { getTransferService } from "./api/transfer-route";
import { getApprovals } from "./approvals";
import { getAutomationRules } from "./automation";
import { getRecordService } from "./records";

/** A deal of somebody with a colleague who may write it and one who may only read it. */
async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const [owner, writes, reads] = [
    (await addAccessTestMember(admin)).ctx,
    (await addAccessTestMember(admin)).ctx,
    (await addAccessTestMember(admin)).ctx,
  ];
  const teams = (ctx: OrgContext) => {
    const service = getRecordService(ctx).dealTeams;
    if (!service) throw new Error("No deal teams");
    return service;
  };
  const settings = await teams(admin).configure(
    {
      layoutIds: ["Deals:layout:default"],
      roles: [{ name: "Engineer", active: true, revenue: 25, overlay: 0 }],
      ...{ preferred: false, splits: { revenue: true, overlay: false } },
    },
    0,
  );
  const role = settings.roles[0]?.id ?? "";
  const records = getRecordService(admin);
  const account = await records.create("Accounts", { Account_Name: "Port" });
  const deal = async (name: string) => {
    const { id } = await records.create("Deals", {
      ...{ Deal_Name: name, Stage: "Qualification", Closing_Date: "2027-01-01", Amount: 1000 },
      ...{ Account_Name: { module: "Accounts", id: account.id }, Owner: owner.userId },
    } as never);
    return id;
  };
  const join = (id: string) =>
    teams(admin).add(id, [
      { user: writes.userId, role, access: "read_write" },
      { user: reads.userId, role, access: "read" },
    ]);
  const people = async (id: string) =>
    (await teams(admin).of(id))?.lines.map(({ user, percent }) => [user, percent]);
  const team = [
    [owner.userId, 50],
    [writes.userId, 25],
    [reads.userId, 25],
  ];
  const fields = async (id: string) => (await records.get("Deals", id)).fields;
  return { admin, owner, writes, reads, teams, role, deal, join, people, team, fields };
}

async function importDeals(ctx: OrgContext, headers: string[], row: string[]) {
  const transfer = getTransferService();
  const text = [headers, row].map((cells) => cells.join(",")).join("\n");
  const { uploadId } = await transfer.previewImport(ctx, "Deals", {
    ...{ name: "deals.csv", bytes: new TextEncoder().encode(text), charset: "UTF-8" },
  });
  const { id } = await transfer.runImport(ctx, "Deals", uploadId, {
    ...{ mode: "update", matchField: "Deal_Name", ignoreEmptyOnUpdate: false, defaults: [] },
    mapping: headers.map((field, column) => ({ column, field })),
  });
  return vi.waitFor(async () => {
    const job = await transfer.getImport(ctx, id);
    expect(job.status).not.toBe("running");
    return job;
  });
}

it("an import by a member follows the access and keeps owner and team", async () => {
  const { owner, writes, reads, deal, join, people, team, fields } = await setup();
  const id = await deal("Harbour");
  await join(id);
  expect(
    (await importDeals(writes, ["Deal_Name", "Next_Step"], ["Harbour", "Call"])).counts,
  ).toEqual({ created: 0, updated: 1, skipped: 0, errors: 0 });
  expect((await fields(id)).Next_Step).toBe("Call");
  const taken = ["Deal_Name", "Next_Step", "Owner"];
  expect((await importDeals(writes, taken, ["Harbour", "Mine", writes.userId])).rows).toMatchObject(
    [{ outcome: "error", code: "permission_denied" }],
  );
  expect((await importDeals(reads, ["Deal_Name", "Next_Step"], ["Harbour", "x"])).counts).toEqual(
    expect.objectContaining({ updated: 0, errors: 1 }),
  );
  await expect(
    importDeals(owner, ["Deal_Name", "Deal_Team__s"], ["Harbour", "x"]),
  ).rejects.toMatchObject({ code: "mapping_system_field" });
  expect(await fields(id)).toMatchObject({ Next_Step: "Call", Owner: owner.userId });
  expect(await people(id)).toEqual(team);
});

it("a workflow writes a deal without touching its team, and settles a new owner in it", async () => {
  const { admin, writes, reads, deal, join, people, team, fields } = await setup();
  const rule = (name: string, to: string, field: string, value: string) =>
    getAutomationRules().saveWorkflow(admin, {
      ...{ module: "Deals", name, description: "", active: true },
      trigger: { kind: "field", match: "any", fields: [{ field: "Next_Step", to }], repeat: true },
      branches: [
        { criteria: null, actions: [{ kind: "field_update", field, value }], scheduled: [] },
      ],
    });
  await rule("Describe", "Describe", "Description", "by rule");
  await rule("Hand over", "Hand over", "Owner", writes.userId);
  const id = await deal("Harbour");
  await join(id);
  const work = async () => {
    const queue = new PostgresJobQueue(
      jobCatalog,
      () => Date.now() + 3_600_000,
      () => 1,
    );
    const handlers = jobHandlers();
    return runDueJobs({ queue, catalog: jobCatalog, handlers, organizationId: admin.orgId });
  };
  // Started by a member, done by the application.
  await getRecordService(writes).update("Deals", id, { Next_Step: "Describe" });
  expect((await work()).failures).toEqual([]);
  expect((await fields(id)).Description).toBe("by rule");
  expect(await people(id)).toEqual(team);
  await getRecordService(writes).update("Deals", id, { Next_Step: "Hand over" });
  expect((await work()).failures).toEqual([]);
  expect((await fields(id)).Owner).toBe(writes.userId);
  expect(await people(id)).toEqual([
    [writes.userId, 75],
    [reads.userId, 25],
  ]);
});

it("a deal that waits for approval keeps its team until the decision, and after it", async () => {
  const { admin, owner, writes, reads, teams, role, deal, join, people, team, fields } =
    await setup();
  const approver = (await addAccessTestMember(admin)).ctx;
  const id = await deal("Harbour");
  await join(id);
  const { processes } = getApprovals();
  const process = await processes.create(admin, "approval", {
    ...{ name: "Every edit", module: "Deals", trigger: "edit" },
    steps: [{ name: "Step", rule: "any", approvers: { kind: "users", refs: [approver.userId] } }],
    onApprove: [{ kind: "field_update", field: "Description", value: "approved" }],
  });
  await processes.update(admin, "approval", process.id, { active: true });
  await getRecordService(owner).update("Deals", id, { Next_Step: "Ask" });
  const less = { user: reads.userId, role, access: "read" as const };
  for (const who of [owner, writes]) {
    expect((await teams(who).of(id))?.lines).toHaveLength(3);
    await expect(teams(who).remove(id, reads.userId)).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
    await expect(teams(who).change(id, { ...less, access: "read_write" })).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
  }
  expect(await people(id)).toEqual(team);
  const { items } = await getApprovals().listQueue(approver, { type: "approval" });
  await getApprovals().decide(approver, items[0]?.id ?? "", "approve");
  expect((await fields(id)).Description).toBe("approved");
  expect(await people(id)).toEqual(team);
  await teams(writes).remove(id, reads.userId);
  expect(await people(id)).toHaveLength(2);
});

it("no portal can show the team of a deal", () => {
  for (const audience of ["Contacts", "Partner_Contacts"] as const)
    expect(() =>
      validatePortalModules(
        {
          Deals: {
            ...{ enabled: true, actions: { view: true } },
            fields: [{ apiName: "Deal_Team__s", mode: "read" }],
          },
        },
        audience,
      ),
    ).toThrow(expect.objectContaining({ code: "validation" }));
});
