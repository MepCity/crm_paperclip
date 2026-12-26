import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { AutomationEngine } from "../automation/engine";
import { ActionLibrary } from "../automation/library";
import type { RuleRecordsFactory } from "../automation/records";
import { AutomationRules } from "../automation/rules";
import type { WebhookSender } from "../automation/webhook";
import { RecordLockedForApprovalError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { withOrg } from "../tenancy";
import { addTestMember, createTestOrganization } from "../testing";
import { ApprovalService } from "./service";

it("snapshots the first matching rule and commits one set of actions under concurrent decisions", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: first } = await addTestMember(ctx, "member");
  const { ctx: second } = await addTestMember(ctx, "member");
  const users = async () => [ctx.userId, first.userId, second.userId];
  const records = createFixtureRecordService(ctx, { system: true, listMemberIds: users });
  const observedStatus: string[] = [];
  const webhook = vi.fn<WebhookSender>(async () => {
    const status = await withOrg(
      ctx,
      async (tx) =>
        (
          await tx.execute(sql`
      SELECT status FROM approval_requests WHERE organization_id = ${ctx.orgId}`)
        ).rows[0]?.status,
    );
    observedStatus.push(String(status));
    return { status: 204 };
  });
  const recordsFor: RuleRecordsFactory = () =>
    Object.assign(records, {
      assertUnlocked: async () => {},
    });
  const engine = new AutomationEngine({ records: recordsFor, webhook });
  const service = new ApprovalService({
    systemRecords: () => records,
    storeActions: (...args) => engine.storeApprovalActions(...args),
    runActions: (...args) => engine.runScheduled(...args),
  });
  const fields = async (_ctx: typeof ctx, module: string) =>
    (await records.getModule(module)).fields;
  await new AutomationRules({ engine, fields }).setWebhooksEnabled(ctx, true);
  const actions = new ActionLibrary({ fields });
  const saved = await actions.save(ctx, {
    module: "Leads",
    name: "Send approval",
    description: "",
    action: { kind: "webhook", method: "POST", url: "https://example.test/approval", fields: [] },
  });
  const process = await service.processes.create(ctx, "approval", {
    name: "Lead approval",
    description: "Two routes",
    module: "Leads",
    trigger: "create",
    active: true,
    rules: [
      {
        criteria: {
          kind: "criteria",
          criteria: { field: "Company", comparator: "equal", value: "Other" },
        },
        steps: [{ name: "Other review", approvers: { kind: "record_owner" }, rule: "any" }],
      },
      {
        flow: "parallel",
        approverEdit: { kind: "fields", fields: ["Description"] },
        steps: [
          { name: "First", approvers: { kind: "users", refs: [first.userId] }, rule: "any" },
          { name: "Second", approvers: { kind: "users", refs: [second.userId] }, rule: "any" },
          {
            name: "Automatic",
            approvers: { kind: "user_field", field: "Owner" },
            rule: "any",
            onApprove: [{ kind: "field_update", field: "Company", value: "Checked automatically" }],
          },
        ],
        onApprove: [
          { kind: "field_update", field: "Description", value: "Approved" },
          {
            kind: "create_task",
            subject: "Follow up",
            dueInDays: null,
            priority: null,
            status: null,
            ownerId: ctx.userId,
            description: "",
          },
          { kind: "saved", actionId: saved.id },
        ],
      },
    ],
  });
  const record = await records.create("Leads", { Last_Name: "Approval test", Company: "Match" });
  // A user lookup with no resolvable member is automatic. The real record still has its owner.
  await service.afterWrite(ctx, {
    eventId: randomUUID(),
    module: "Leads",
    kind: "create",
    label: "Approval test",
    previous: undefined,
    record: { ...record, fields: { ...record.fields, Owner: null } },
  });
  const pending = await service.listQueue(first, { type: "approval" });
  const request = pending.items[0];
  if (!request) throw new Error("Missing request");
  expect(request.rulePosition).toBe(2);
  expect(request.openStages).toEqual([
    { step: 1, name: "First" },
    { step: 2, name: "Second" },
  ]);
  expect(await service.counts(second)).toMatchObject({ approval: 1 });
  expect((await records.get("Leads", record.id)).fields.Company).toBe("Checked automatically");
  await expect(
    service.assertEditable(first, "Leads", [record.id], "update", ["Description"]),
  ).resolves.toBeUndefined();
  await expect(
    service.assertEditable(first, "Leads", [record.id], "update", ["Company"]),
  ).rejects.toBeInstanceOf(RecordLockedForApprovalError);
  await actions.save(
    ctx,
    {
      ...saved,
      action: { kind: "webhook", method: "POST", url: "https://example.test/changed", fields: [] },
    },
    { id: saved.id, revision: saved.revision },
  );
  // Both a renamed process and replacement rules leave the request intact.
  await service.processes.update(ctx, "approval", process.id, {
    name: "Renamed",
    active: false,
    rules: [{ steps: [{ name: "New stage", approvers: { kind: "record_owner" }, rule: "any" }] }],
  });
  const results = await Promise.allSettled([
    service.decide(first, request.id, "approve", { step: 1, revision: 0 }),
    service.decide(second, request.id, "approve", { step: 2, revision: 0 }),
    service.decide(second, request.id, "approve", { step: 2, revision: 0 }),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
  const detail = await service.detail(ctx, request.id);
  expect(detail.request).toMatchObject({
    status: "approved",
    rulePosition: 2,
    processName: "Lead approval",
  });
  expect(detail.actions.filter(({ action }) => action === "auto_approved")).toHaveLength(1);
  expect(detail.steps.map(({ status }) => status)).toEqual(["approved", "approved", "approved"]);
  expect((await records.get("Leads", record.id)).fields.Description).toBe("Approved");
  const stored = await withOrg(
    ctx,
    async (tx) =>
      (
        await tx.execute(sql`SELECT id, status, actions
    FROM automation_runs WHERE organization_id = ${ctx.orgId} AND approval_request_id = ${request.id}
    ORDER BY event_key`)
      ).rows,
  );
  expect(stored).toHaveLength(2);
  expect(stored[0]).toMatchObject({ status: "done", actions: [{ state: "done" }] });
  expect(stored[1]).toMatchObject({
    status: "done",
    actions: [{ state: "done" }, { state: "done" }, { state: "done", saved: { id: saved.id } }],
  });
  expect(observedStatus).toEqual(["approved"]);
  await engine.runScheduled(ctx.orgId, String(stored[1]?.id));
  expect(webhook).toHaveBeenCalledTimes(1);
  expect(webhook).toHaveBeenCalledWith(
    expect.objectContaining({ url: "https://example.test/approval" }),
  );
});

it("rewinds the chosen stage and limits resubmission of a rejected record to 180 days", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: submitter } = await addTestMember(ctx, "member");
  const { ctx: reviewer } = await addTestMember(ctx, "member");
  const records = createFixtureRecordService(ctx, { system: true });
  const service = new ApprovalService({ systemRecords: () => records });
  await service.processes.create(ctx, "approval", {
    name: "Return to stage",
    module: "Leads",
    trigger: "create_or_edit",
    active: true,
    rules: [
      {
        rejectionScope: "choose",
        editRejected: false,
        steps: ["First", "Second"].map((name) => ({
          name,
          approvers: { kind: "users" as const, refs: [reviewer.userId] },
          rule: "any" as const,
        })),
      },
    ],
  });
  const record = await records.create("Leads", { Last_Name: "Returned", Company: "Example" });
  await service.afterWrite(submitter, {
    module: "Leads",
    kind: "create",
    label: "Returned",
    previous: undefined,
    record,
  });
  const first = (await service.listQueue(reviewer, { type: "approval" })).items[0];
  if (!first) throw new Error("Missing approval");
  await service.decide(reviewer, first.id, "approve", { step: 1, revision: 0 });
  const returned = await service.decide(reviewer, first.id, "reject", {
    step: 2,
    returnTo: 1,
    revision: 1,
    comment: "Return for review",
  });
  expect(returned.request.openStages).toEqual([{ step: 1, name: "First" }]);
  await expect(
    service.decide(reviewer, first.id, "approve", { step: 1, revision: 0 }),
  ).rejects.toThrow();
  await service.decide(reviewer, first.id, "reject", {
    step: 1,
    returnTo: 0,
    revision: 2,
    comment: "Rejected",
  });
  await expect(
    service.assertEditable(submitter, "Leads", [record.id], "update", ["Description"]),
  ).rejects.toBeInstanceOf(RecordLockedForApprovalError);
  expect(await service.recordStatus(submitter, "Leads", record.id)).toMatchObject({
    status: "rejected",
    canResubmit: true,
    canEdit: false,
  });
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE approval_requests SET decided_at = now() - interval '181 days'
    WHERE organization_id = ${ctx.orgId} AND id = ${first.id}`),
  );
  expect(await service.recordStatus(submitter, "Leads", record.id)).toMatchObject({
    canResubmit: false,
  });
  await expect(service.resubmit(submitter, "Leads", record.id, first.id)).rejects.toThrow();
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE approval_requests SET decided_at = now() - interval '179 days'
    WHERE organization_id = ${ctx.orgId} AND id = ${first.id}`),
  );
  await service.resubmit(submitter, "Leads", record.id, first.id);
  const current = await service.listQueue(reviewer, { type: "approval" });
  expect(current.items).toHaveLength(1);
  expect(current.items[0]?.id).not.toBe(first.id);
  await expect(service.resubmit(submitter, "Leads", record.id, first.id)).rejects.toThrow();
});
