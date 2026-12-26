import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createAdminResetToken,
  type OrgContext,
  removeMember,
  requireOrgContext,
  withOrg,
} from "@crm/core";
import {
  cloneProfile,
  getAccessSnapshot,
  getHierarchyPreference,
  getProfile,
  listMemberAccess,
  listProfiles,
  previewHierarchy,
  saveHierarchy,
  setMemberAccess,
  updateProfile,
} from "@crm/core/access";
import { callConnection } from "@crm/core/connections";
import { CustomizationService } from "@crm/core/customization";
import { addTestFields, fieldBase, retireTestField } from "@crm/core/customization/test-fields";
import { saveMaskingSettings } from "@crm/core/masking";
import { NO_MASKING } from "@crm/core/masking/model";
import { createPortalAdminService, hashPortalSlug, resolvePortalSlug } from "@crm/core/portals";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import {
  changeSandbox,
  createSandbox,
  deleteSandbox,
  deployChanges,
  deploymentHistory,
  enterableSandboxes,
  listSandboxes,
  rebuildSandbox,
  type SandboxInput,
  sandboxChanges,
  setSandboxActive,
} from "@crm/core/sandbox";
import { saveDefaultPolicy, saveTrustedDomain } from "@crm/core/security";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { createWebformService } from "@crm/core/webforms";
import { closeDb, createDb, type Database, schema } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { getGlobalSetService } from "@/lib/customization";
import { getMadeModules, moduleNameGuard } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";
import { getTemplateStore } from "@/server/mail/templates";

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", url.toString());
  db = createDb(url.toString());
  tenant = await createTenantDatabase(db.$client, []);
  const repository = createRecordStoreRepository(tenant);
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

const organization = async () => {
  const { ctx, admin } = await createTestOrganization();
  return { ctx, headers: admin.headers };
};
type Org = Awaited<ReturnType<typeof organization>>;
const input = (org: Org, more: Partial<SandboxInput> = {}): SandboxInput => ({
  name: "Trial",
  description: "",
  address: "trial",
  kind: "configuration",
  pages: null,
  modules: [],
  recordLimit: 100,
  userIds: [org.ctx.userId],
  ...more,
});
const enter = (org: Pick<Org, "headers">, slug: string) => requireOrgContext(org.headers, slug);
const noFiles = async () => {};
let tenant: Awaited<ReturnType<typeof createTenantDatabase>>;
/** Read as the application does, on the restricted connection. */
const rows = async (orgId: string, text: string, values: unknown[] = []) =>
  (await tenant.withOrg({ orgId }, (tx) => tx.query(text, values))).rows;

const SECRET = "https://hooks.example.com/services/T0/very-secret-path";
const rule = (name: string) => ({
  module: "Leads",
  name,
  description: "",
  active: true,
  trigger: { kind: "record", on: "create", repeat: true },
  branches: [
    {
      criteria: null,
      actions: [
        {
          kind: "webhook",
          url: SECRET,
          method: "POST",
          fields: [],
          parameters: [{ name: "team", value: "parameter-secret" }],
        },
      ],
      scheduled: [],
    },
  ],
});
const lead = (name: string) => ({ Last_Name: name, Company: "Company" });

it("keeps a sandbox apart from production, and only the invited get in", async () => {
  const org = await organization();
  const { ctx } = org;
  const other = await addAccessTestMember(ctx, { profile: "administrator" });
  const record = await getRecordService(ctx).create("Leads", lead("Production"));
  const sandbox = await createSandbox(ctx, input(org));

  const inside = await enter(org, sandbox.slug);
  expect(inside).toMatchObject({ sandboxOf: ctx.orgId, orgName: "Trial" });
  // An administrator of production who is not on the list gets the answer of an unknown address.
  await expect(enter(other, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });

  // Records and configuration: nothing of production can be read or changed from inside.
  const service = getRecordService(inside);
  await expect(service.get("Leads", record.id)).rejects.toMatchObject({ code: "not_found" });
  await service.delete("Leads", [record.id]).catch(() => undefined);
  expect(await getRecordService(ctx).get("Leads", record.id)).toMatchObject({ id: record.id });
  const made = await service.create("Leads", lead("Sandbox"));
  expect(made.id).not.toBe(record.id);
  await expect(getRecordService(ctx).get("Leads", made.id)).rejects.toMatchObject({
    code: "not_found",
  });
  await addTestFields(inside, "Leads", [
    {
      ...fieldBase,
      apiName: "Only_Here",
      label: "Only here",
      dataType: "text",
    },
  ]);
  const fields = async (of: typeof ctx) =>
    (await getRecordService(of).getModule("Leads")).fields.map(({ apiName }) => apiName);
  expect(await fields(inside)).toContain("Only_Here");
  expect(await fields(ctx)).not.toContain("Only_Here");
  expect((await getRecordService(ctx).get("Leads", record.id)).fields.Last_Name).toBe("Production");

  // The restricted connection sees one organization at a time.
  for (const table of ["record_store_entries", "access_profiles", "sandboxes", "audit_log"])
    expect(
      await rows(inside.orgId, `SELECT 1 FROM ${table} WHERE organization_id = $1`, [ctx.orgId]),
    ).toEqual([]);

  // Sandboxes are managed in production only, and nobody makes one inside another.
  await expect(listSandboxes(inside)).rejects.toMatchObject({ code: "permission_denied" });
  await expect(createSandbox(inside, input(org))).rejects.toMatchObject({
    code: "permission_denied",
  });

  await setSandboxActive(ctx, sandbox.id, false);
  await expect(enter(org, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });
  await setSandboxActive(ctx, sandbox.id, true);
  await enter(org, sandbox.slug);
});

it("ends the way in with the membership of production", async () => {
  const org = await organization();
  const guest = await addAccessTestMember(org.ctx, { profile: "standard" });
  const sandbox = await createSandbox(
    org.ctx,
    input(org, { userIds: [org.ctx.userId, guest.ctx.userId] }),
  );
  await enter(guest, sandbox.slug);
  await expect(
    removeMember(await enter(org, sandbox.slug), { userId: guest.ctx.userId }),
  ).rejects.toMatchObject({ messageKey: "sandboxOnly" });
  await removeMember(org.ctx, { userId: guest.ctx.userId });
  await expect(enter(guest, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });
  expect((await listSandboxes(org.ctx))[0]?.userIds).toEqual([org.ctx.userId]);
});

it("closes at once to somebody whose rights in production change", async () => {
  const org = await organization();
  const { ctx } = org;
  const profiles = await listProfiles(ctx);
  const standard = profiles.find(({ kind }) => kind === "standard")?.id ?? "";
  const { id: managers } = await cloneProfile(ctx, { sourceProfileId: standard, name: "Managers" });
  const { permissions } = await getProfile(ctx, managers);
  const allow = (manageSandbox: boolean) =>
    updateProfile(ctx, {
      profileId: managers,
      permissions: { ...permissions, admin: { ...permissions.admin, manageSandbox } },
    });
  await allow(true);
  const chief = await addAccessTestMember(ctx, { profile: "administrator" });
  const helper = await addAccessTestMember(ctx, { profile: "standard" });
  await setMemberAccess(ctx, { userId: helper.ctx.userId, profileId: managers });
  const userIds = [ctx.userId, chief.ctx.userId, helper.ctx.userId].sort();
  const sandbox = await createSandbox(ctx, input(org, { userIds }));
  for (const person of [chief, helper]) await enter(person, sandbox.slug);

  // Demoted, and without the right to manage sandboxes: both are out, and off the switcher.
  await setMemberAccess(ctx, { userId: chief.ctx.userId, profileId: standard });
  await allow(false);
  for (const person of [chief, helper]) {
    await expect(enter(person, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });
    expect(await enterableSandboxes(person.ctx)).toEqual([]);
  }
  await enter(org, sandbox.slug);
  const [shown] = await listSandboxes(ctx);
  expect(shown?.pausedIds).toEqual([chief.ctx.userId, helper.ctx.userId].sort());

  // Saving the list lets them in again, with the rights of today.
  const change = (ids: string[]) =>
    changeSandbox(ctx, sandbox.id, shown?.revision ?? 0, {
      name: "Trial",
      description: "",
      userIds: ids,
    });
  const saved = await change([ctx.userId, chief.ctx.userId]);
  expect(saved.pausedIds).toEqual([]);
  expect((await getAccessSnapshot(await enter(chief, sandbox.slug))).profileKind).toBe("standard");
  // Off the list is out as well.
  await expect(enter(helper, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });
});

it("asks for the right to manage sandboxes", async () => {
  const org = await organization();
  const plain = await addAccessTestMember(org.ctx, { profile: "standard" });
  await expect(listSandboxes(plain.ctx)).rejects.toMatchObject({ code: "permission_denied" });
  await expect(createSandbox(plain.ctx, input(org))).rejects.toMatchObject({
    code: "permission_denied",
  });
  const foreign = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  await expect(sandboxChanges(foreign.ctx, sandbox.id)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(deleteSandbox(foreign.ctx, sandbox.id, noFiles)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(enter(foreign, sandbox.slug)).rejects.toMatchObject({ code: "not_found" });
});

it("carries no secret into the copy and sends nothing out of it", async () => {
  const org = await organization();
  const { ctx } = org;
  await getAutomationRules().saveWorkflow(ctx, rule("Hook"));
  await getAutomationRules().setWebhooksEnabled(ctx, true);
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const [copied] = await rows(
    inside.orgId,
    "SELECT to_jsonb(r)::text AS row FROM workflow_rules r WHERE organization_id = $1 AND name <> 'Big Deal Rule'",
    [inside.orgId],
  );
  expect(copied?.row).toContain("hooks.example.com/hidden-value-");
  expect(copied?.row).not.toContain("very-secret");
  expect(copied?.row).not.toContain("parameter-secret");
  await expect(getAutomationRules().setWebhooksEnabled(inside, true)).rejects.toMatchObject({
    messageKey: "sandboxOnly",
  });
  await expect(
    callConnection(inside, { connection: "Any", url: "https://api.example.com/" }),
  ).rejects.toMatchObject({ messageKey: "sandboxOnly" });
});

it("has what every organization starts with only once, as production does", async () => {
  const org = await organization();
  const { ctx } = org;
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const ready = (orgId: string) =>
    rows(
      orgId,
      `SELECT id FROM email_templates WHERE organization_id = $1
       UNION ALL SELECT id FROM workflow_rules WHERE organization_id = $1`,
      [orgId],
    );
  expect(await ready(ctx.orgId)).toHaveLength(2);
  expect(await ready(inside.orgId)).toEqual(await ready(ctx.orgId));
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);
  // The sandbox has its own copy, and giving older organizations theirs adds none to it.
  const file = "../../../../../packages/db/migrations/0347_path_finder_for_all.sql";
  const owner = createDb(process.env.DATABASE_URL ?? "");
  await owner.$client
    .query(await readFile(new URL(file, import.meta.url), "utf8"))
    .finally(() => closeDb(owner));
  const finders = "SELECT id FROM path_finders WHERE organization_id = $1";
  expect(await rows(ctx.orgId, finders, [ctx.orgId])).toHaveLength(1);
  expect(await rows(inside.orgId, finders, [inside.orgId])).toHaveLength(1);
});

it("deploys chosen changes with what they need, and puts secrets back", async () => {
  const org = await organization();
  const { ctx } = org;
  const hook = await getAutomationRules().saveWorkflow(ctx, rule("Hook"));
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);

  await addTestFields(inside, "Leads", [
    {
      ...fieldBase,
      apiName: "Channel",
      label: "Channel",
      dataType: "text",
    },
  ]);
  const stored = await getAutomationRules().getWorkflow(inside, hook.id);
  await getAutomationRules().saveWorkflow(
    inside,
    {
      ...rule("Hook 2"),
      branches: [
        {
          ...stored.branches[0],
          criteria: {
            rows: [{ field: "Channel", comparator: "equal", value: "web" }],
            pattern: "1",
          },
        },
      ],
    },
    { id: hook.id, revision: stored.revision },
  );
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  const byKind = (kind: string) => changes.filter((change) => change.kind === kind);
  expect(byKind("field")).toMatchObject([{ name: "Channel", action: "added", conflict: false }]);
  expect(byKind("workflow_rule")).toMatchObject([
    { name: "Hook 2", action: "changed", needs: expect.arrayContaining([byKind("field")[0]?.id]) },
  ]);
  expect(JSON.stringify(changes)).not.toMatch(/secret|hooks\.example/);

  const pick = (list: typeof changes) => list.map(({ id, state }) => ({ id, state }));
  await expect(
    deployChanges(ctx, sandbox.id, {
      changes: pick(byKind("workflow_rule")),
      overwrite: false,
      note: "",
    }),
  ).rejects.toMatchObject({ messageKey: "changeSetNeeds" });
  // Refused as a whole: nothing of it arrived.
  expect((await getAutomationRules().getWorkflow(ctx, hook.id)).name).toBe("Hook");

  await deployChanges(ctx, sandbox.id, {
    changes: pick(changes),
    overwrite: false,
    note: "First",
  });
  const live = await getAutomationRules().getWorkflow(ctx, hook.id);
  expect(live).toMatchObject({ name: "Hook 2", active: true });
  expect(JSON.stringify(live)).toContain(SECRET);
  expect(JSON.stringify(live)).toContain("parameter-secret");
  expect(
    (await getRecordService(ctx).getModule("Leads")).fields.some(
      ({ apiName }) => apiName === "Channel",
    ),
  ).toBe(true);
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);
  const [entry] = await deploymentHistory(ctx);
  expect(entry).toMatchObject({ sandboxName: "Trial", note: "First", deployedBy: ctx.userId });
  const audit = await rows(
    ctx.orgId,
    "SELECT action, target_name FROM audit_log WHERE area = 'sandbox_deployment'",
  );
  expect(audit).toEqual(expect.arrayContaining([{ action: "updated", target_name: "Hook 2" }]));
  expect(JSON.stringify([entry, audit])).not.toMatch(/secret|example\.com/);
});

it("notices what production changed since, and undoes a deployment that fails", async () => {
  const org = await organization();
  const { ctx } = org;
  const hook = await getAutomationRules().saveWorkflow(ctx, rule("Hook"));
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  await getAutomationRules().saveWorkflow(inside, rule("From the sandbox"), {
    id: hook.id,
    revision: 1,
  });
  await getAutomationRules().saveWorkflow(ctx, rule("From production"), {
    id: hook.id,
    revision: 1,
  });
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(changes).toMatchObject([{ kind: "workflow_rule", conflict: true }]);
  const chosen = changes.map(({ id, state }) => ({ id, state }));
  await expect(
    deployChanges(ctx, sandbox.id, { changes: chosen, overwrite: false, note: "" }),
  ).rejects.toMatchObject({ messageKey: "changeSetConflict" });
  await deployChanges(ctx, sandbox.id, { changes: chosen, overwrite: true, note: "" });
  expect((await getAutomationRules().getWorkflow(ctx, hook.id)).name).toBe("From the sandbox");
  // The same list again is no longer what was seen.
  await expect(
    deployChanges(ctx, sandbox.id, { changes: chosen, overwrite: true, note: "" }),
  ).rejects.toMatchObject({ messageKey: "changeSetOutdated" });

  // A field and a profile whose name production has given out: neither arrives.
  await addTestFields(inside, "Leads", [
    {
      ...fieldBase,
      apiName: "Half",
      label: "Half",
      dataType: "text",
    },
  ]);
  for (const of of [inside, ctx]) {
    const standard = (await listProfiles(of)).find(({ kind }) => kind === "standard");
    await cloneProfile(of, { sourceProfileId: standard?.id ?? "", name: "Same name" });
  }
  const later = (await sandboxChanges(ctx, sandbox.id)).changes;
  expect(later.map(({ kind }) => kind).sort()).toEqual(["field", "layout", "profile"]);
  await expect(
    deployChanges(ctx, sandbox.id, {
      changes: later.map(({ id, state }) => ({ id, state })),
      overwrite: true,
      note: "",
    }),
  ).rejects.toMatchObject({ messageKey: "configurationNameTaken" });
  expect(
    (await getRecordService(ctx).getModule("Leads")).fields.map(({ apiName }) => apiName),
  ).not.toContain("Half");
  expect(await deploymentHistory(ctx)).toHaveLength(1);
});

it("carries a new module, and copies the newest records with their parents", async () => {
  const org = await organization();
  const { ctx } = org;
  const records = getRecordService(ctx);
  const account = await records.create("Accounts", { Account_Name: "Parent" });
  await records.create("Accounts", { Account_Name: "Newer" });
  const deal = await records.create("Deals", {
    Deal_Name: "Deal",
    Stage: "Qualification",
    Closing_Date: "2027-01-31",
    Account_Name: { module: "Accounts", id: account.id },
  });
  await records.create("Leads", lead("Not copied"));
  const sandbox = await createSandbox(
    ctx,
    input(org, { kind: "partial", modules: ["Deals"], recordLimit: 100 }),
  );
  const inside = await enter(org, sandbox.slug);
  const copy = getRecordService(inside);
  expect((await copy.get("Deals", deal.id)).fields.Account_Name).toMatchObject({ id: account.id });
  expect((await copy.get("Accounts", account.id)).fields.Account_Name).toBe("Parent");
  expect((await copy.list("Leads", { viewId: "all-leads", page: 1, perPage: 10 })).records).toEqual(
    [],
  );
  await copy.update("Deals", deal.id, { Deal_Name: "Changed" });
  expect((await records.get("Deals", deal.id)).fields.Deal_Name).toBe("Deal");

  const project = await getMadeModules(inside).create({
    singular: "Building Site",
    plural: "Building Sites",
    profileIds: [],
  });
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(changes.find(({ kind }) => kind === "module")).toMatchObject({ name: "Building Sites" });
  await deployChanges(
    ctx,
    sandbox.id,
    { changes: changes.map(({ id, state }) => ({ id, state })), overwrite: false, note: "" },
    { assertModuleNames: moduleNameGuard(ctx.orgId) },
  );
  expect((await getMadeModules(ctx).list()).map(({ apiName }) => apiName)).toEqual([
    project.apiName,
  ]);
  const live = await records.create(project.apiName, { Name: "Real" });
  expect((await records.get(project.apiName, live.id)).fields.Name).toBe("Real");
  // Records made in the sandbox stay there.
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);

  const again = await rebuildSandbox(ctx, sandbox.id, noFiles);
  expect(again.slug).toBe(sandbox.slug);
  const fresh = await enter(org, again.slug);
  expect(fresh.orgId).not.toBe(inside.orgId);
  expect((await getRecordService(fresh).get("Deals", deal.id)).fields.Deal_Name).toBe("Deal");

  await deleteSandbox(ctx, sandbox.id, noFiles);
  await expect(enter(org, again.slug)).rejects.toMatchObject({ code: "not_found" });
  expect(await listSandboxes(ctx)).toEqual([]);
  expect((await records.get("Deals", deal.id)).fields.Deal_Name).toBe("Deal");
});

it("fills sample data, allows two sandboxes, and keeps their names and addresses apart", async () => {
  const org = await organization();
  const { ctx } = org;
  await getRecordService(ctx).create("Leads", lead("Real person"));
  const first = await createSandbox(ctx, input(org, { kind: "sample" }));
  const inside = await enter(org, first.slug);
  const leads = await getRecordService(inside).list("Leads", {
    viewId: "all-leads",
    page: 1,
    perPage: 100,
  });
  expect(leads.records).toHaveLength(10);
  expect(JSON.stringify(leads.records)).not.toContain("Real person");
  await expect(createSandbox(ctx, input(org, { address: "x" }))).rejects.toMatchObject({
    code: "validation",
  });
  await expect(createSandbox(ctx, input(org, { name: "Second" }))).rejects.toMatchObject({
    code: "validation",
  });
  await createSandbox(ctx, input(org, { name: "Second", address: "second" }));
  await expect(
    createSandbox(ctx, input(org, { name: "Third", address: "third" })),
  ).rejects.toMatchObject({ messageKey: "sandboxLimit" });
});

it("carries global sets with their fields, never past a value that records hold", async () => {
  const org = await organization();
  const { ctx } = org;
  const [sets, records] = [getGlobalSetService(ctx), getRecordService(ctx)];
  const [used, spare] = [
    await sets.create({ name: "Region", values: [{ label: "North" }, { label: "South" }] }),
    await sets.create({ name: "Spare", values: [{ label: "One" }] }),
  ];
  const field = { dataType: "picklist" as const, globalSet: used, picklist: [] };
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: "Region", label: "Region", ...field },
  ]);
  const held = await records.create("Leads", { ...lead("Holder"), Region: "South" });

  // A field reads its values from the set, so the set comes along whatever was chosen.
  const narrow = await createSandbox(
    ctx,
    input(org, { name: "Narrow", address: "narrow", pages: ["taxes"] }),
  );
  const options = async (context: typeof ctx, name = "Region") =>
    (await getRecordService(context).getModule("Leads")).fields
      .find(({ apiName }) => apiName === name)
      ?.picklist?.map(({ storedValue }) => storedValue);
  expect(await options(await enter(org, narrow.slug))).toEqual(["North", "South"]);

  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const trial = getGlobalSetService(inside);
  const save = async (labels: readonly string[]) => {
    const { revision, name, values } = await trial.read(used);
    await trial.save(used, revision, {
      name,
      values: labels.map((label) => {
        const known = values.find(({ displayValue }) => displayValue === label);
        return { label, ...(known ? { value: known.storedValue } : {}) };
      }),
    });
  };
  const deploy = async () => {
    const { changes } = await sandboxChanges(ctx, sandbox.id);
    const chosen = changes.map(({ id, state }) => ({ id, state }));
    await deployChanges(ctx, sandbox.id, { changes: chosen, overwrite: false, note: "" });
    return changes;
  };
  await save(["North", "South", "West"]);
  const colours = await trial.create({ name: "Colour", values: [{ label: "Red" }] });
  await addTestFields(inside, "Leads", [
    {
      ...fieldBase,
      apiName: "Colour",
      label: "Colour",
      dataType: "picklist",
      globalSet: colours,
      picklist: [],
    },
  ]);
  await trial.remove(spare);
  const criteria = { field: "Region", comparator: "equal", value: "West" };
  const west = rule("West");
  await getAutomationRules().saveWorkflow(inside, {
    ...west,
    branches: west.branches.map((one) => ({
      ...one,
      criteria: { rows: [criteria], pattern: "1" },
    })),
  });
  const changes = await deploy();
  const needs = (kind: string) => changes.find((one) => one.kind === kind)?.needs;
  // A field needs its new set, and a rule the set that has the value it asks for.
  expect(needs("field")).toContain(`global_set/${colours}`);
  expect(needs("workflow_rule")).toContain(`global_set/${used}`);
  expect(await options(ctx)).toEqual(["North", "South", "West"]);
  expect(await options(ctx, "Colour")).toEqual(["Red"]);
  expect((await sets.list()).map(({ id }) => id)).not.toContain(spare);
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);

  await save(["North", "West"]);
  await expect(deploy()).rejects.toThrow("South");
  expect(await options(ctx)).toEqual(["North", "South", "West"]);
  await records.update("Leads", held.id, { Region: "North" });
  await deploy();
  expect(await options(ctx)).toEqual(["North", "West"]);
});

const plainField = (apiName: string) => ({
  ...fieldBase,
  apiName,
  label: apiName,
  dataType: "text" as const,
});
const onField = (name: string, field: string, value = "x") => {
  const whole = rule(name);
  const criteria = { rows: [{ field, comparator: "equal", value }], pattern: "1" };
  return { ...whole, branches: whole.branches.map((one) => ({ ...one, criteria })) };
};
const everything = async (org: Org, id: string, overwrite = false) => {
  const { changes } = await sandboxChanges(org.ctx, id);
  await deployChanges(
    org.ctx,
    id,
    { changes: changes.map(({ id: one, state }) => ({ id: one, state })), overwrite, note: "" },
    { assertModuleNames: moduleNameGuard(org.ctx.orgId) },
  );
  return changes;
};

it("opens no public door: neither a portal nor a web form", async () => {
  const org = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const [portals, forms] = [createPortalAdminService({}), createWebformService()];
  const slug = `p-${randomUUID().slice(0, 8)}`;
  await expect(portals.createPortal(inside, { name: "Portal", slug })).rejects.toMatchObject({
    messageKey: "sandboxOnly",
  });
  const form = await forms.createForm(inside, { name: "Contact us", module: "Leads" });
  await expect(forms.publish(inside, form.id)).rejects.toMatchObject({ messageKey: "sandboxOnly" });
  await expect(forms.activate(inside, form.id)).rejects.toMatchObject({
    messageKey: "sandboxOnly",
  });

  // An address that exists all the same leads nowhere; the same one of production does.
  const door = async (orgId: string, key: string) => {
    await withOrg({ ...org.ctx, orgId }, (tx) =>
      tx.insert(schema.publicEndpointKeys).values({
        organizationId: orgId,
        keyHash: hashPortalSlug(key),
        kind: "portal",
        targetId: randomUUID(),
      }),
    );
    return resolvePortalSlug(key);
  };
  expect(await door(inside.orgId, `${slug}-in`)).toBeNull();
  expect(await door(org.ctx.orgId, `${slug}-out`)).toMatchObject({ orgId: org.ctx.orgId });
});

it("does not delete a field that a web form of production still asks for", async () => {
  const org = await organization();
  const { ctx } = org;
  await addTestFields(ctx, "Leads", [plainField("Channel")]);
  const forms = createWebformService();
  const form = await forms.createForm(ctx, { name: "Contact us", module: "Leads" });
  const asked = ["Last_Name", "Company", "Channel"].map((fieldApiName) => ({
    ...{ fieldApiName, label: fieldApiName, hidden: false },
    required: fieldApiName !== "Channel",
  }));
  await forms.updateDraft(ctx, form.id, { fields: asked });
  await forms.publish(ctx, form.id);
  const sandbox = await createSandbox(ctx, input(org));
  await retireTestField(await enter(org, sandbox.slug), "Leads", "Channel");
  await expect(everything(org, sandbox.id)).rejects.toThrow("Contact us");
  const { fields } = await getRecordService(ctx).getModule("Leads");
  expect(fields.map(({ apiName }) => apiName)).toContain("Channel");
});

it("does not deploy what names something production has deleted since", async () => {
  const org = await organization();
  const { ctx } = org;
  await addTestFields(ctx, "Leads", [plainField("Channel")]);
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  await retireTestField(ctx, "Leads", "Channel");
  await getAutomationRules().saveWorkflow(inside, onField("By channel", "Channel"));
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(changes.find(({ kind }) => kind === "workflow_rule")?.obstacles).toEqual([
    { reason: "missing", items: ["Channel"] },
  ]);
  await expect(everything(org, sandbox.id)).rejects.toMatchObject({
    messageKey: "changeSetObstacle",
  });
});

it("deploys the business card of a module", async () => {
  const org = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const card = async (of: typeof org.ctx) =>
    (await fixtureCustomizationPort().readEffective(of.orgId, "Leads")).businessCard;
  const { fields, revision } = await getRecordService(inside).getModuleProjection("Leads");
  const { layouts } = await fixtureCustomizationPort().readEffective(inside.orgId, "Leads");
  const chosen = fields.filter(({ apiName }) => apiName === "Company").map(({ id }) => id);
  const command = {
    type: "businessCard.save" as const,
    card: { layoutId: layouts[0]?.id ?? "", shown: true, fields: chosen },
  };
  await new CustomizationService(inside, fixtureCustomizationPort(), true).execute(
    "Leads",
    { expectedRevision: revision, command },
    [command.type],
  );
  expect(await everything(org, sandbox.id)).toMatchObject([{ kind: "business_card" }]);
  expect(await card(org.ctx)).toMatchObject({ fields: chosen });
  expect((await sandboxChanges(org.ctx, sandbox.id)).changes).toEqual([]);
});

it("never takes a module of the sandbox for another one that production made since", async () => {
  const org = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const make = (of: typeof org.ctx, singular: string) =>
    getMadeModules(of).create({ singular, plural: `${singular}s`, profileIds: [] });
  await make(inside, "First");
  await everything(org, sandbox.id);
  const theirs = await make(org.ctx, "Their");
  const mine = await make(inside, "Mine");
  expect(mine.apiName).not.toBe(theirs.apiName);
  const changes = await everything(org, sandbox.id);
  expect(changes.filter(({ conflict }) => conflict)).toEqual([]);
  expect((await getMadeModules(org.ctx).list()).map(({ plural }) => plural).sort()).toEqual([
    "Firsts",
    "Mines",
    "Theirs",
  ]);
});

it("lets one of two deployments at the same time win, as a whole", async () => {
  const org = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  await addTestFields(inside, "Leads", [plainField("Channel")]);
  await getAutomationRules().saveWorkflow(inside, onField("By channel", "Channel"));
  const done = await Promise.allSettled([1, 2, 3].map(() => everything(org, sandbox.id)));
  expect(done.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(await deploymentHistory(org.ctx)).toHaveLength(1);
  expect((await sandboxChanges(org.ctx, sandbox.id)).changes).toEqual([]);
  expect(
    (await getAutomationRules().listWorkflows(org.ctx)).map(({ name }) => name).sort(),
  ).toEqual(["Big Deal Rule", "By channel"]);
});

it("gives an administrator of a sandbox no power over the accounts of production", async () => {
  const org = await organization();
  const { ctx } = org;
  const chief = await addAccessTestMember(ctx, { profile: "administrator" });
  const helper = await addAccessTestMember(ctx, { profile: "standard" });
  const [target, guest] = [chief.ctx.userId, helper.ctx.userId];
  const sandbox = await createSandbox(ctx, input(org, { userIds: [ctx.userId, target, guest] }));
  const inside = await enter(org, sandbox.slug);
  const profileId = (await listProfiles(inside)).find(({ kind }) => kind === "administrator")?.id;
  await setMemberAccess(inside, { userId: guest, profileId });
  const raised = await enter(helper, sandbox.slug);
  expect(raised.role).toBe("admin");
  await expect(createAdminResetToken(raised, { userId: target })).rejects.toMatchObject({
    messageKey: "passwordResetElsewhere",
  });
});

it("keeps security policies and trusted domains out of a sandbox", async () => {
  const org = await organization();
  const sandbox = await createSandbox(org.ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  const refused = { messageKey: "sandboxOnly" };
  await expect(saveDefaultPolicy(inside, {}, null)).rejects.toMatchObject(refused);
  await expect(
    saveTrustedDomain(inside, null, { name: "x", description: "", domain: "https://a.example" }),
  ).rejects.toMatchObject(refused);
});

it("deploys a layout once the field production has deleted is gone from it too", async () => {
  const org = await organization();
  const { ctx } = org;
  await addTestFields(ctx, "Leads", [plainField("Channel")]);
  const sandbox = await createSandbox(ctx, input(org));
  const inside = await enter(org, sandbox.slug);
  await addTestFields(inside, "Leads", [plainField("Region")]);
  await retireTestField(ctx, "Leads", "Channel");
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(changes.find(({ kind }) => kind === "layout")?.obstacles).toEqual([
    { reason: "missing", items: ["Channel"] },
  ]);
  await retireTestField(inside, "Leads", "Channel");
  await everything(org, sandbox.id, true);
  const { fields } = await getRecordService(ctx).getModule("Leads");
  const names = fields.map(({ apiName }) => apiName);
  expect(names).toContain("Region");
  expect(names).not.toContain("Channel");
});

it("leaves team modules in production, with all that names them", async () => {
  const org = await organization();
  const { ctx } = org;
  const { apiName: module } = await getMadeModules(ctx).createTeam({
    ...{ singular: "Leave", plural: "Leaves", teamspaceId: "default", folderId: null },
  });
  const record = await getRecordService(ctx).create(module, { Name: "Secret" });
  const template = (name: string, of: string) =>
    getTemplateStore(ctx).create({
      ...{ name, module: of, subject: "S", bodyHtml: "<p>x</p>", status: "active" },
      ...{ folderId: null, attachmentIds: [] },
    });
  const letters = [await template("Of the team", module), await template("Of leads", "Leads")];
  for (const { id } of letters)
    await getTemplateStore(ctx).setSharing(id, { visibility: "public", shares: [] });
  const sandbox = await createSandbox(
    ctx,
    input(org, { kind: "partial", modules: ["Leads"], recordLimit: 100 }),
  );
  await expect(
    createSandbox(
      ctx,
      input(org, { ...{ name: "Two", address: "two" }, kind: "partial", modules: [module] }),
    ),
  ).rejects.toMatchObject({ code: "validation" });
  const inside = await enter(org, sandbox.slug);
  expect((await getMadeModules(inside).list()).map(({ apiName }) => apiName)).not.toContain(module);
  const held = await rows(
    inside.orgId,
    `SELECT data::text AS text, module, entry_key FROM record_store_entries
     WHERE organization_id = $1 UNION ALL
     SELECT items::text, known::text, '' FROM teamspaces WHERE organization_id = $1 UNION ALL
     SELECT name, module, '' FROM email_templates WHERE organization_id = $1`,
    [inside.orgId],
  );
  expect(JSON.stringify(held)).toContain("Of leads");
  for (const word of [module, "Of the team", "Secret"])
    expect(JSON.stringify(held).match(new RegExp(`\\b${word}\\b`))).toBeNull();
  // A module made there is no team module of production, and nothing of the team is a change.
  const made = await getMadeModules(inside).create({
    ...{ singular: "Site", plural: "Sites", profileIds: [] },
  });
  expect(made.apiName).not.toBe(module);
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(JSON.stringify(changes)).not.toMatch(new RegExp(`\\b${module}\\b|Of the team`));
  await deployChanges(
    ctx,
    sandbox.id,
    { changes: changes.map(({ id, state }) => ({ id, state })), overwrite: true, note: "" },
    { assertModuleNames: moduleNameGuard(ctx.orgId) },
  );
  expect((await getRecordService(ctx).get(module, record.id)).fields.Name).toBe("Secret");
  expect((await getAccessSnapshot(ctx)).teamModules?.has(module)).toBe(true);
});

it("keeps the masks of production over the copied values, whatever profile somebody takes", async () => {
  const org = await organization();
  const { ctx } = org;
  const phone = "+905417008919";
  const contact = await getRecordService(ctx).create("Contacts", {
    Last_Name: "Masked",
    Phone: phone,
  });
  const profiles = await listProfiles(ctx);
  const standard = profiles.find(({ kind }) => kind === "standard")?.id ?? "";
  const chief = await addAccessTestMember(ctx, { profile: "administrator" });
  const userIds = [ctx.userId, chief.ctx.userId];
  const sandbox = await createSandbox(
    ctx,
    input(org, { kind: "partial", modules: ["Contacts"], recordLimit: 100, userIds }),
  );
  // The version of the rights is asked anew each time, as between two requests.
  const inside = { ...(await enter(chief, sandbox.slug)), accessVersion: undefined };
  const shown = async () => {
    const access = await getAccessSnapshot(inside);
    const record = await getRecordService(inside).get("Contacts", contact.id);
    return { phone: record.fields.Phone, open: access.masks?.get("Contacts")?.get("Phone")?.open };
  };
  expect(await shown()).toEqual({ phone, open: undefined });

  // Set after the copy was made, and asked at once although nothing changed inside.
  const { revision, ...off } = NO_MASKING;
  const save = (of: typeof ctx, allowed: string[], at: number) =>
    saveMaskingSettings(
      of,
      {
        ...off,
        enabled: true,
        fields: { Contacts: { Phone: { style: "full", count: null, profiles: allowed } } },
      },
      at,
    );
  const { settings } = await save(ctx, [standard], revision);
  expect((await shown()).phone).not.toContain("7008919");
  // Somebody inside can be given the profile that may see the value; it does not help.
  const own = await listProfiles(inside);
  expect(own.some(({ id }) => id === standard)).toBe(true);
  const helper = { ...(await enter(org, sandbox.slug)), accessVersion: undefined };
  await setMemberAccess(helper, { userId: chief.ctx.userId, profileId: standard });
  await getRecordService(helper).update("Contacts", contact.id, {
    Owner: chief.ctx.userId,
  });
  expect((await shown()).phone).not.toContain("7008919");
  await expect(save(inside, [standard], 0)).rejects.toBeTruthy();

  const administrator = profiles.find(({ kind }) => kind === "administrator")?.id ?? "";
  await save(ctx, [administrator], settings.revision);
  expect((await shown()).open).toBe(true);
});

it("takes the hierarchy along and gives people added later the managers of production", async () => {
  const org = await organization();
  const { ctx } = org;
  const [top, middle, low] = await Promise.all(
    [1, 2, 3].map(async () => (await addAccessTestMember(ctx)).ctx.userId),
  );
  if (!top || !middle || !low) throw new Error("No people");
  await setMemberAccess(ctx, { userId: low, reportsTo: middle });
  await setMemberAccess(ctx, { userId: middle, reportsTo: top });
  const reporting = { kind: "reporting", unmanaged: "superiors" } as const;
  await saveHierarchy(ctx, reporting, (await previewHierarchy(ctx, reporting)).version);
  const sandbox = await createSandbox(ctx, input(org, { userIds: [ctx.userId, top, middle, low] }));
  const inside = await enter(org, sandbox.slug);
  expect(await getHierarchyPreference(inside)).toMatchObject(reporting);
  const managers = () => managersOf(inside);
  expect(await managers()).toMatchObject({ [low]: middle, [middle]: top, [top]: null });
  // Changed in the copy the other way round, and then set to production's lines again.
  await setMemberAccess(inside, { userId: low, reportsTo: null });
  await setMemberAccess(inside, { userId: middle, reportsTo: null });
  await setMemberAccess(inside, { userId: top, reportsTo: low });
  const [shown] = await listSandboxes(ctx);
  await changeSandbox(ctx, sandbox.id, shown?.revision ?? 0, {
    ...{ name: "Trial", description: "", userIds: [ctx.userId, top, middle, low] },
  });
  expect(await managers()).toMatchObject({ [low]: middle, [middle]: top, [top]: null });
  expect((await managersOf(ctx))[low]).toBe(middle);
});

const managersOf = async (ctx: OrgContext) =>
  Object.fromEntries((await listMemberAccess(ctx)).map((row) => [row.userId, row.reportsTo]));
