import { createInvitation, revokeInvitation, withOrg } from "@crm/core";
import { cloneProfile, createRole, getProfile, listProfiles, listRoles } from "@crm/core/access";
import { type Criterion, listDeletions, readStorage } from "@crm/core/data-admin";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { definitionPorts } from "@/lib/definitions/ports";
import { getRecordService } from "@/lib/records";
import { getTemplateStore } from "@/server/mail/templates";
import { deleteUnused, findUnused } from "./admin-tools";

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", url.toString());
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
  vi.unstubAllEnvs();
  if (db) await closeDb(db);
});

const never: Criterion[] = [{ field: "lastUsedAt", operator: "never", value: "" }];
const noUsers: Criterion[] = [{ field: "users", operator: "is", value: "0" }];

it("finds and deletes unused items, and keeps what is in use", async () => {
  const { ctx } = await createTestOrganization();
  const other = await createTestOrganization();
  const member = await addAccessTestMember(ctx, { profile: "standard" });
  await expect(findUnused(member.ctx, "views", never)).rejects.toMatchObject({
    code: "permission_denied",
  });

  // Views: ready-made ones are never offered.
  const service = getRecordService(ctx);
  const view = await service.createView?.("Leads", {
    name: "Mine",
    columns: ["Full_Name"],
    criteria: null,
    sort: null,
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const views = await findUnused(ctx, "views", never);
  expect(views.map(({ id, createdBy }) => [id, createdBy])).toEqual([[view?.id, ctx.userId]]);
  expect(await findUnused(other.ctx, "views", never)).toEqual([]);

  // Templates, one of them used by a rule.
  const templates = getTemplateStore(ctx);
  const [free, used] = await Promise.all(
    ["Free", "Used"].map((name) =>
      templates.create({ module: "Leads", name, subject: "s", bodyHtml: "<p>b</p>" }),
    ),
  );
  const rule = await getAutomationRules().saveWorkflow(ctx, {
    module: "Leads",
    name: "Mail",
    description: "",
    active: false,
    trigger: { kind: "record", on: "create", repeat: true },
    branches: [
      {
        criteria: null,
        actions: [
          {
            kind: "email",
            recipients: [{ kind: "record_owner" }],
            subject: "",
            body: "",
            templateId: used?.id,
          },
        ],
        scheduled: [],
      },
    ],
  });
  const found = await findUnused(ctx, "templates", never);
  expect(new Map(found.map(({ name, blocked }) => [name, blocked]))).toEqual(
    new Map([
      ["Big Deal Alert", "in_use"],
      ["Free", null],
      ["Used", "in_use"],
    ]),
  );
  const result = await deleteUnused(ctx, "templates", never, [free?.id, used?.id, "unknown"]);
  expect(result.deleted.map(({ name }) => name)).toEqual(["Free"]);
  expect(result.kept.map(({ name }) => name)).toEqual(["Used", null]);
  expect((await templates.list()).map(({ name }) => name)).toEqual(["Used", "Big Deal Alert"]);

  // What was used after the list was shown no longer meets the criteria.
  await templates.markUsed(used?.id ?? "");
  expect((await findUnused(ctx, "templates", never)).map(({ name }) => name)).toEqual([
    "Big Deal Alert",
  ]);

  const rules = await findUnused(ctx, "workflows", [
    { field: "status", operator: "is", value: "inactive" },
    { field: "trigger", operator: "is", value: "create" },
  ]);
  expect(rules.map(({ id }) => id)).toEqual([rule.id]);
  expect((await deleteUnused(other.ctx, "workflows", never, [rule.id])).deleted).toEqual([]);
  expect((await deleteUnused(ctx, "workflows", never, [rule.id])).deleted).toHaveLength(1);

  // Roles and profiles: only those without users.
  const top = (await listRoles(ctx)).find(({ parentRoleId }) => parentRoleId === null);
  const parent = await createRole(ctx, { name: "Region", parentRoleId: top?.id ?? "" });
  const child = await createRole(ctx, { name: "City", parentRoleId: parent.id });
  const roles = await findUnused(ctx, "roles", noUsers);
  expect(roles.map(({ id }) => id)).not.toContain(top?.id);
  expect(roles.find(({ id }) => id === parent.id)?.blocked).toBe("in_use");
  const removed = await deleteUnused(ctx, "roles", noUsers, [child.id, parent.id, top?.id]);
  expect(removed.deleted.map(({ name }) => name)).toEqual(["City"]);
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: standard?.id ?? "",
    name: "Old profile",
  });
  // An invitation counts as long as somebody can still accept it, as on the page of the profile.
  const invited = (await listRoles(ctx)).find(({ name }) => name === "Region")?.id ?? "";
  const blocked = async () => [
    (await findUnused(ctx, "profiles", noUsers)).find(({ id }) => id === profile.id)?.blocked,
    (await findUnused(ctx, "roles", noUsers)).find(({ id }) => id === invited)?.blocked,
    (await getProfile(ctx, profile.id)).hasPendingInvitations,
  ];
  const { invitation } = await createInvitation(ctx, {
    email: "invited@example.test",
    role: "member",
    profileId: profile.id,
    roleId: invited,
  });
  expect(await blocked()).toEqual(["in_use", "in_use", true]);
  await revokeInvitation(ctx, { invitationId: invitation.id });
  expect(await blocked()).toEqual([null, null, false]);
  expect((await findUnused(ctx, "profiles", noUsers)).map(({ id }) => id)).toEqual([profile.id]);
  expect((await deleteUnused(ctx, "profiles", noUsers, [profile.id])).deleted).toHaveLength(1);

  // A deleted report can be restored from the reports.
  const ports = await definitionPorts();
  const report = await ports.reports.create(
    ctx,
    {
      module: "Leads",
      name: "Old report",
      description: "",
      columns: ["Full_Name"],
      criteria: null,
      grouping: [],
      aggregates: [],
      sort: null,
      folder: "Sales",
    },
    { idempotencyKey: "one" },
  );
  if (!report.ok) throw new Error(report.error.code);
  expect((await deleteUnused(ctx, "reports", never, [report.value.id])).deleted).toHaveLength(1);
  const bin = await ports.reports.listDeleted(ctx);
  expect(bin.ok && bin.value.map(({ name }) => name)).toEqual(["Old report"]);

  const history = await listDeletions(ctx, { tools: ["templates", "roles"] });
  expect(history.map(({ tool, name }) => [tool, name])).toEqual([
    ["roles", "City"],
    ["templates", "Free"],
  ]);
  expect(await listDeletions(other.ctx, { tools: ["templates", "roles"] })).toEqual([]);
  expect(
    await listDeletions(ctx, { tools: ["templates"], before: new Date(Date.now() - 60_000) }),
  ).toEqual([]);
  // The files and drafts queries run on real tables, too.
  expect((await readStorage(ctx)).files.count).toBe(0);
});

it("refuses criteria that do not belong to the feature", async () => {
  const { ctx } = await createTestOrganization();
  await expect(findUnused(ctx, "roles", never)).rejects.toMatchObject({ code: "validation" });
  await expect(findUnused(ctx, "users", never)).rejects.toMatchObject({ code: "validation" });
  await expect(deleteUnused(ctx, "views", [], ["x"])).rejects.toMatchObject({ code: "validation" });
});

it("keeps a role that somebody is invited to while unused roles are deleted", async () => {
  const { ctx } = await createTestOrganization();
  const observer = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  onTestFinished(() => observer.end());
  const top = (await listRoles(ctx)).find(({ parentRoleId }) => parentRoleId === null);
  const role = await createRole(ctx, { name: "Quiet", parentRoleId: top?.id ?? "" });
  const waiting = async (count: number) => {
    await vi.waitFor(
      async () => {
        const { rows } = await observer.query(`SELECT count(*)::int AS total FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        expect(rows[0]?.total).toBe(count);
      },
      { timeout: 10_000, interval: 50 },
    );
  };
  const holder = await observer.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT 1 FROM organizations WHERE id = $1 FOR NO KEY UPDATE", [ctx.orgId]);
  // Both wait for this lock; the invitation is first in line.
  const invitation = createInvitation(ctx, {
    email: "late@example.test",
    role: "member",
    roleId: role.id,
  });
  await waiting(1);
  const deletion = deleteUnused(ctx, "roles", noUsers, [role.id]);
  await waiting(2);
  await holder.query("COMMIT");
  holder.release();
  await invitation;
  expect(await deletion).toMatchObject({ deleted: [], kept: [{ name: "Quiet" }] });
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT role_id FROM invitations WHERE organization_id = ${ctx.orgId}`),
  );
  expect(rows).toEqual([{ role_id: role.id }]);
});
