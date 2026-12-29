import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { handleAuthRequest, requireOrgContext, withOrg } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions, updateProfile } from "@crm/core/access";
import { type AuditQuery, listAudit, listLogins, recordSettingChanges } from "@crm/core/audit-log";
import { ForbiddenError, ValidationError } from "@crm/core/errors";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { sql } from "@crm/db";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteRole } from "@/app/crm/v9/settings/roles/[roleId]/route";
import { POST as createRole, GET as listRoles } from "@/app/crm/v9/settings/roles/route";
import { getTransferService } from "@/lib/api/transfer-route";
import { definitionPorts } from "@/lib/definitions/ports";
import { runStoredReport } from "@/lib/definitions/reports";
import { getRecordService } from "@/lib/records";
import { getRecycleBinService } from "@/lib/recycle-bin";
import { notingPurge } from "./purge";
import { auditedRecord } from "./readable";

type Organization = Awaited<ReturnType<typeof createTestOrganization>>;
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

describe("audit log", () => {
  let org: Organization;
  let other: Organization;
  let member: Awaited<ReturnType<typeof addAccessTestMember>>;

  beforeAll(async () => {
    org = await createTestOrganization();
    other = await createTestOrganization();
    member = await addAccessTestMember(org.ctx, {});
  });

  const settings = (method: string, path: string, body?: unknown) =>
    new Request(`${origin}/crm/v9/settings/${path}`, {
      method,
      headers: {
        cookie: org.admin.headers.get("cookie") ?? "",
        "X-CRM-ORG": org.org.slug,
        origin,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const entries = async (query: AuditQuery = {}, ctx = org.ctx) =>
    (await listAudit(ctx, query, auditedRecord(ctx))).entries;

  it("redacts lookup-derived target IDs from older settings audit entries", async () => {
    await recordSettingChanges(org.ctx, [
      {
        area: "modules_fields",
        action: "updated",
        module: "Accounts",
        targetId: "custom-CustomModule7-Secret_Link",
      },
    ]);
    expect((await entries({ entity: "setting:modules_fields", limit: 1 }))[0]).toMatchObject({
      module: "Accounts",
      action: "updated",
      targetId: null,
    });
  });

  it("notes a changed setting once it is stored, and a deletion under the old name", async () => {
    const { roles } = await (
      await listRoles(settings("GET", "roles"), { params: Promise.resolve({}) })
    ).json();
    const refused = await createRole(settings("POST", "roles", { name: "" }), {
      params: Promise.resolve({}),
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const created = await createRole(
      settings("POST", "roles", { name: "Audited", parent_role_id: roles[0].id }),
      { params: Promise.resolve({}) },
    );
    expect(created.status).toBe(200);
    const { role } = await created.json();
    const removed = await deleteRole(
      settings("DELETE", `roles/${role.id}?transfer_role_id=${roles[0].id}`),
      { params: Promise.resolve({ roleId: role.id }) },
    );

    const found = await entries({ entity: "setting:roles" });
    expect(found.at(-1)).toMatchObject({
      action: "created",
      area: "roles",
      targetId: role.id,
      targetName: "Audited",
      actorId: org.ctx.userId,
    });
    expect(removed.status).toBe(204);
    expect(found[0]).toMatchObject({ action: "deleted", targetName: "Audited" });
    expect(found).toHaveLength(2);
  });

  it("lists changes of records with the settings, newest first", async () => {
    const records = getRecordService(org.ctx);
    const { id } = await records.create("Leads", { Last_Name: "Watched", Company: "Audit" });
    await records.update("Leads", id, { Company: "Audit 2" });
    await records.delete("Leads", [id]);
    await recordSettingChanges(org.ctx, [
      { area: "tags", action: "created", module: "Leads", targetName: "VIP" },
    ]);

    const found = await entries();
    expect(
      found.slice(0, 4).map(({ area, action, targetName }) => [area, action, targetName]),
    ).toEqual([
      ["tags", "created", "VIP"],
      [null, "deleted", "Watched"],
      [null, "updated", "Watched"],
      [null, "created", "Watched"],
    ]);
    expect(found[1]?.open).toBe(false);
    expect(
      (await entries({ entity: "record:Leads", action: "updated" })).map((e) => e.targetId),
    ).toEqual([id]);
    expect(await entries({ actorId: member.ctx.userId })).toEqual([]);
    expect(await entries({ before: new Date(0) })).toEqual([]);

    const first = await listAudit(org.ctx, { limit: 2 });
    const second = await listAudit(org.ctx, { limit: 2, cursor: first.next });
    expect([...first.entries, ...second.entries]).toEqual(found.slice(0, 4));
    await expect(listAudit(org.ctx, { cursor: "nonsense" })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("keeps the name of a record that was deleted for good", async () => {
    const records = getRecordService(org.ctx);
    const { id } = await records.create("Leads", { Last_Name: "Purged", Company: "Audit" });
    await records.update("Leads", id, { Company: "Updated before purge" });
    await records.delete("Leads", [id]);
    const bin = getRecycleBinService(org.ctx);
    const { entries: deleted } = await bin.list({ page: 1, perPage: 30 });
    const entry = deleted.find((row) => row.name === "Purged");
    await notingPurge(org.ctx, () => bin.purge([entry?.id ?? ""]));
    expect((await entries({ action: "purged" })).map((e) => [e.module, e.targetName])).toEqual([
      ["Leads", "Purged"],
    ]);
    expect(
      (await entries({ entity: "record:Leads" })).filter(({ targetId }) => targetId === id),
    ).toMatchObject([
      { action: "deleted", targetName: "Purged", open: false },
      { action: "updated", targetName: "Purged", open: false },
      { action: "created", targetName: "Purged", open: false },
    ]);
    expect(
      (await entries({ entity: "record:Leads", action: "updated", limit: 1 }))[0],
    ).toMatchObject({ targetId: id, targetName: "Purged", open: false });
  });

  it("removes the export files that may hold a record deleted for good", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "exports-"));
    vi.stubEnv("MEP_EXPORTS_DIR", folder);
    try {
      const transfer = getTransferService();
      const records = getRecordService(org.ctx);
      const { id } = await records.create("Contacts", { Last_Name: "Exported" });
      const contacts = await transfer.runExport(org.ctx, { module: "Contacts", fields: "all" });
      const deals = await transfer.runExport(org.ctx, { module: "Deals", fields: "all" });
      await records.delete("Contacts", [id]);
      const bin = getRecycleBinService(org.ctx);
      const { entries: deleted } = await bin.list({ page: 1, perPage: 30 });
      const entry = deleted.find((row) => row.name === "Exported");
      await notingPurge(org.ctx, () => bin.purge([entry?.id ?? ""]));
      const files = (await transfer.listExports(org.ctx)).map((job) => [job.id, job.file]);
      expect(files).toEqual([
        [deals.id, "stored"],
        [contacts.id, "erased"],
      ]);
      expect(await readdir(path.join(folder, org.ctx.orgId))).toEqual([`${deals.id}.csv.gz`]);
    } finally {
      vi.unstubAllEnvs();
      await rm(folder, { recursive: true, force: true });
    }
  });

  describe("deleting for good", () => {
    let folder: string;
    beforeEach(async () => {
      folder = await mkdtemp(path.join(tmpdir(), "exports-"));
      vi.stubEnv("MEP_EXPORTS_DIR", folder);
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await rm(folder, { recursive: true, force: true });
    });
    const entryOf = async (id: string) =>
      (await getRecycleBinService(org.ctx).list({ page: 1, perPage: 100 })).entries.find(
        (row) => row.recordId === id,
      )?.id ?? "";
    const purged = async () =>
      (await entries({ entity: "setting:recycle_bin", limit: 100 })).map((e) => e.targetId);
    const exported = async (module: "Leads" | "Contacts" | "Deals") =>
      (await getTransferService().runExport(org.ctx, { module, fields: "all" })).id;
    const fileOf = async (id: string) =>
      (await getTransferService().listExports(org.ctx)).find((job) => job.id === id)?.file;

    it("notes and erases everything that goes with a parent", async () => {
      const records = getRecordService(org.ctx);
      const account = await records.create("Accounts", { Account_Name: "Parent" });
      const deal = await records.create("Deals", {
        Deal_Name: "Child",
        Account_Name: { module: "Accounts", id: account.id },
        Stage: "Qualification",
        Closing_Date: "2027-01-31",
      });
      const [deals, leads] = [await exported("Deals"), await exported("Leads")];
      await records.delete("Accounts", [account.id]);
      const entry = await entryOf(account.id);
      await notingPurge(org.ctx, () => getRecycleBinService(org.ctx).purge([entry]));
      expect(await purged()).toEqual(expect.arrayContaining([account.id, deal.id]));
      expect([await fileOf(deals), await fileOf(leads)]).toEqual(["erased", "stored"]);
      const history = (await entries({ entity: "record:Deals", limit: 100 })).filter(
        ({ targetId }) => targetId === deal.id,
      );
      expect(new Set(history.map(({ targetName }) => targetName))).toEqual(new Set(["Child"]));
    });

    it("notes and erases also after more records than fit into one call", async () => {
      const total = 150_000;
      const file = await exported("Leads");
      await notingPurge(org.ctx, async () =>
        Array.from({ length: total }, (_, index) => ({
          ...{ module: "Leads", recordId: `many-${index}`, name: `Name ${index}` },
        })),
      );
      const { rows } = await withOrg(org.ctx, (tx) =>
        tx.execute(sql`SELECT count(*)::int AS noted FROM audit_log
          WHERE organization_id = ${org.ctx.orgId} AND target_id LIKE 'many-%'`),
      );
      expect(rows).toEqual([{ noted: total }]);
      expect(await fileOf(file)).toBe("erased");
    }, 60_000);

    it("notes what emptying the bin removed, whatever others did meanwhile", async () => {
      const records = getRecordService(org.ctx);
      await getRecycleBinService(org.ctx).empty();
      const back = await records.create("Leads", { Last_Name: "Back", Company: "Audit" });
      await records.delete("Leads", [back.id]);
      const late = await records.create("Contacts", { Last_Name: "Late" });
      const [contacts, leads] = [await exported("Contacts"), await exported("Leads")];
      const entry = await entryOf(back.id);
      let finish = () => {};
      const finished = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let begun = () => {};
      const working = new Promise<void>((resolve) => {
        begun = resolve;
      });
      const others = records.atomically?.(async () => {
        await getRecycleBinService(org.ctx).restore([entry]);
        await records.delete("Contacts", [late.id]);
        begun();
        await finished;
      });
      await working;
      // It has looked into the bin and waits for its turn while the others are not done.
      const emptying = notingPurge(org.ctx, () => getRecycleBinService(org.ctx).empty());
      await new Promise((resolve) => setTimeout(resolve, 100));
      finish();
      await Promise.all([others, emptying]);
      expect((await records.get("Leads", back.id)).id).toBe(back.id);
      const noted = await purged();
      expect([noted.includes(late.id), noted.includes(back.id)]).toEqual([true, false]);
      expect([await fileOf(contacts), await fileOf(leads)]).toEqual(["erased", "stored"]);
    });
  });

  it("names records only to those who may read them, field by field", async () => {
    const [standard] = (await listProfiles(org.ctx)).filter(({ kind }) => kind === "standard");
    const clone = await cloneProfile(org.ctx, {
      sourceProfileId: standard?.id ?? "",
      name: "Security without leads",
    });
    const permissions = structuredClone(clone.permissions);
    permissions.admin.userManagement = true;
    permissions.modules.Leads.view = false;
    await updateProfile(org.ctx, { profileId: clone.id, permissions });
    const reader = await addAccessTestMember(org.ctx, { profile: clone.id });
    const records = getRecordService(org.ctx);
    const Owner = reader.ctx.userId;
    const lead = await records.create("Leads", { Last_Name: "Lead", Company: "Audit", Owner });
    const own = await records.create("Contacts", { Last_Name: "Own", Phone: "+1 555 0100", Owner });
    const others = await records.create("Contacts", { Last_Name: "Others", Phone: "+1 555 0101" });
    const meeting = await records.create("Events", {
      Event_Title: "Meeting",
      Meeting_Venue__s: "In-office",
      Start_DateTime: "2027-01-31T09:00:00.000Z",
      End_DateTime: "2027-01-31T10:00:00.000Z",
      Owner,
    });
    const revealed = (module: string, targetId: string, name: string) => ({
      ...{ area: "field_masking" as const, action: "revealed" as const, module, targetId },
      targetName: `${name} · ${module === "Events" ? "Description" : "Phone"}`,
    });
    const purge = (module: string) => ({
      ...{ area: "recycle_bin" as const, action: "purged" as const, module },
      ...{ targetId: `${module}-1`, targetName: "Somebody" },
    });
    const changes = [
      revealed("Leads", lead.id, "Lead"),
      revealed("Contacts", own.id, "Own"),
      revealed("Contacts", others.id, "Others"),
      revealed("Events", meeting.id, "Meeting"),
      purge("Contacts"),
      purge("Events"),
    ];
    // Each at a time of its own, for the order.
    for (const [index, change] of changes.entries())
      await recordSettingChanges(org.ctx, [change], new Date(Date.now() + 1_000 * index));
    const read = async (ctx: typeof org.ctx) =>
      (await entries({ limit: changes.length }, ctx))
        .reverse()
        .map(({ targetId, targetName }) => [targetId, targetName]);
    // What is gone cannot be asked for its access any more.
    const hidden = [null, null];
    expect(await read(reader.ctx)).toEqual([
      hidden,
      [own.id, "Own · Phone"],
      hidden,
      [meeting.id, "Meeting · Description"],
      hidden,
      hidden,
    ]);
    expect(await read(org.ctx)).toEqual(changes.map((one) => [one.targetId, one.targetName]));

    await putFieldPermissions(org.ctx, {
      profileId: clone.id,
      module: "Contacts",
      fields: ["Full_Name", "Last_Name"].map((field) => ({ field, access: "hidden" })),
    });
    const again = () => requireOrgContext(reader.headers, org.org.slug);
    expect((await read(await again()))[1]).toEqual([own.id, null]);

    // A name in one piece holds only the parts its reader may see.
    await records.update("Contacts", own.id, { First_Name: "Hidden" });
    await putFieldPermissions(org.ctx, {
      profileId: clone.id,
      module: "Contacts",
      fields: [{ field: "First_Name", access: "hidden" }],
    });
    expect((await read(await again()))[1]).toEqual([own.id, "Own · Phone"]);
  });

  it("names a report whose values were uncovered to those who may open it", async () => {
    const [standard] = (await listProfiles(org.ctx)).filter(({ kind }) => kind === "standard");
    const clone = await cloneProfile(org.ctx, {
      sourceProfileId: standard?.id ?? "",
      name: "Security and reports",
    });
    const permissions = structuredClone(clone.permissions);
    permissions.admin.userManagement = true;
    permissions.modules.Leads.view = false;
    await updateProfile(org.ctx, { profileId: clone.id, permissions });
    const reader = await addAccessTestMember(org.ctx, { profile: clone.id });
    const url = new URL(process.env.DATABASE_URL ?? "");
    [url.username, url.password] = ["crm_app", "test-runtime"];
    vi.stubEnv("CRM_DATABASE_URL", url.toString());
    const { reports } = await definitionPorts();
    for (const module of ["Contacts", "Leads"] as const) {
      const report = await reports.create(
        org.ctx,
        {
          ...{ module, name: `Every one of ${module}`, description: "", folder: "Sales" },
          ...{ columns: ["Full_Name"], criteria: null, grouping: [], aggregates: [], sort: null },
        },
        { idempotencyKey: module },
      );
      if (!report.ok) throw new Error(report.error.code);
      await runStoredReport(org.ctx, report.value.id, { uncovered: true });
    }
    const names = (await entries({ limit: 50 }, reader.ctx)).map(({ targetName }) => targetName);
    expect(names).toContain("Every one of Contacts");
    expect(names).not.toContain("Every one of Leads");
    // The page of a report opens with the right to view reports only.
    permissions.features.reports.view = false;
    await updateProfile(org.ctx, { profileId: clone.id, permissions });
    const now = await requireOrgContext(reader.headers, org.ctx.orgSlug);
    const denied = (await entries({ limit: 50 }, now)).map(({ targetName }) => targetName);
    expect(denied).not.toContain("Every one of Contacts");
  });

  it("stays inside the organization and closed to members without the right", async () => {
    expect((await entries({}, other.ctx)).filter((entry) => entry.targetName === "VIP")).toEqual(
      [],
    );
    await expect(listAudit(member.ctx, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listLogins(member.ctx, {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("notes sign-ins, good and bad, for the organizations of the user alone", async () => {
    const signIn = (email: string, password: string) =>
      handleAuthRequest(
        new Request(`${origin}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", "user-agent": "Audit/1" },
          body: JSON.stringify({ email, password }),
        }),
      );
    expect((await signIn(org.admin.user.email, "not-the-password")).status).toBe(401);
    expect((await signIn(`${randomUUID()}@example.test`, "not-the-password")).status).toBe(401);
    // Noted after the answer.
    await vi.waitFor(async () =>
      expect((await listLogins(org.ctx, {})).entries).toMatchObject([
        { userId: org.ctx.userId, outcome: "failed", userAgent: "Audit/1", ipAddress: null },
      ]),
    );
    expect((await listLogins(org.ctx, { outcome: "success" })).entries).toEqual([]);
    expect((await listLogins(other.ctx, {})).entries).toEqual([]);
  });
});
