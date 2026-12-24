import { requireOrgContext } from "@crm/core";
import { cloneProfile, listProfiles } from "@crm/core/access";
import {
  cancelTransfer,
  createTransferKey,
  receiveConfiguration,
  receiverOfKey,
  sendConfiguration,
  transferOverview,
} from "@crm/core/copy-customization";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createSandbox } from "@crm/core/sandbox";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { getGlobalSetService } from "@/lib/customization";
import { getMadeModules, moduleNameGuard } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";

/** What somebody else does after a copy has looked at its receiver and before it writes. */
const meanwhile = vi.hoisted((): { work: (() => Promise<void>) | undefined } => ({
  work: undefined,
}));
vi.mock("../../../../../packages/core/src/inventory-templates/ready-made", async (original) => {
  const actual =
    await original<
      typeof import("../../../../../packages/core/src/inventory-templates/ready-made")
    >();
  return {
    ensureReadyTemplates: async (...input: Parameters<typeof actual.ensureReadyTemplates>) => {
      await meanwhile.work?.();
      return actual.ensureReadyTemplates(...input);
    },
  };
});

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

let tenant: Awaited<ReturnType<typeof createTenantDatabase>>;
type Ctx = Awaited<ReturnType<typeof createTestOrganization>>["ctx"];
const rows = async (orgId: string, text: string) =>
  (await tenant.withOrg({ orgId }, (tx) => tx.query(text, [orgId]))).rows;
const receive = async (ctx: Ctx) =>
  receiveConfiguration(ctx, (await transferOverview(ctx)).incoming?.source?.sentAt ?? "", {
    assertModuleNames: moduleNameGuard(ctx.orgId),
  });
const text = (apiName: string) => ({
  ...fieldBase,
  apiName,
  label: apiName,
  dataType: "text" as const,
});
const rule = (name: string, module: string, criteria: object | null = null) => ({
  module,
  name,
  description: "",
  active: true,
  trigger: { kind: "record", on: "create", repeat: true },
  branches: [
    {
      criteria: criteria && { rows: [criteria], pattern: "1" },
      actions: [
        {
          kind: "webhook",
          url: "https://hooks.example.com/very-secret-path",
          method: "POST",
          fields: [],
          parameters: [],
        },
      ],
      scheduled: [],
    },
  ],
});

it("takes the configuration over without records, people or secrets", async () => {
  const [source, target] = [
    (await createTestOrganization()).ctx,
    (await createTestOrganization()).ctx,
  ];
  await getRecordService(source).create("Leads", { Last_Name: "Source person", Company: "S" });
  await addTestFields(source, "Leads", [text("Channel"), text("Same_Name")]);
  const project = await getMadeModules(source).create({
    singular: "Building Site",
    plural: "Building Sites",
    profileIds: [],
  });
  await getAutomationRules().saveWorkflow(source, rule("Hook", project.apiName));

  // The receiver has records, a field of the same name and a deleted module of the same number.
  await addTestFields(target, "Leads", [text("Same_Name"), text("Old_One")]);
  const lead = await getRecordService(target).create("Leads", {
    Last_Name: "Target person",
    Company: "T",
    Same_Name: "old value",
    Old_One: "old value",
  });
  const old = await getMadeModules(target).create({
    singular: "Building Site",
    plural: "Building Sites",
    profileIds: [],
  });
  expect(old.apiName).toBe(project.apiName);

  const { key } = await createTransferKey(target);
  expect(
    JSON.stringify(
      await rows(
        target.orgId,
        "SELECT to_jsonb(t) AS row FROM configuration_transfers t WHERE organization_id = $1",
      ),
    ),
  ).not.toContain(key);
  expect(await receiverOfKey(source, key)).toEqual({ name: target.orgName });
  await sendConfiguration(source, key);
  // A key works once.
  await expect(sendConfiguration(source, key)).rejects.toMatchObject({ code: "validation" });
  const packed = JSON.stringify(
    await rows(
      target.orgId,
      "SELECT package, salt FROM configuration_transfers t WHERE organization_id = $1",
    ),
  );
  expect(packed).toContain("Channel");
  for (const secret of ["very-secret", "Source person", source.userId])
    expect(packed).not.toContain(secret);

  expect((await transferOverview(target)).blockers.modules).toEqual(["Building Sites"]);
  await expect(receive(target)).rejects.toMatchObject({ messageKey: "transferModules" });
  await getMadeModules(target).delete(old.apiName);
  const done = await receive(target);
  expect(done).toMatchObject({ source: source.orgName, leftOut: [] });

  const fields = (await getRecordService(target).getModule("Leads")).fields.map((f) => f.apiName);
  expect(fields).toEqual(expect.arrayContaining(["Channel", "Same_Name"]));
  expect(fields).not.toContain("Old_One");
  // Records stay, without what they held in the fields that were deleted.
  const kept = (await getRecordService(target).get("Leads", lead.id)).fields;
  expect(kept.Last_Name).toBe("Target person");
  expect(kept.Same_Name ?? null).toBeNull();
  // The number of the deleted module is not given out again; what names the module follows.
  const [arrived] = await getMadeModules(target).list();
  expect(arrived).toMatchObject({ plural: "Building Sites" });
  expect(arrived?.apiName).not.toBe(project.apiName);
  const [hook] = (await getAutomationRules().listWorkflows(target)) as {
    id: string;
    module: string;
    active: boolean;
  }[];
  // Without its address the rule waits, switched off.
  expect(hook).toMatchObject({ module: arrived?.apiName, active: false });
  expect(
    (
      await getRecordService(target).list("Leads", { viewId: "all-leads", page: 1, perPage: 10 })
    ).records.map((record) => record.fields.Last_Name),
  ).toEqual(["Target person"]);

  // Nothing of the package is kept, and nobody can use the key again.
  expect(
    await rows(
      target.orgId,
      `SELECT package, salt, status FROM configuration_transfers WHERE organization_id = $1`,
    ),
  ).toEqual([{ package: null, salt: null, status: "done" }]);
  await expect(sendConfiguration(source, key)).rejects.toMatchObject({ code: "validation" });
  expect((await transferOverview(target)).history).toMatchObject([
    { direction: "received", partner: source.orgName, status: "done" },
  ]);
  expect((await transferOverview(source)).history).toMatchObject([
    { direction: "sent", partner: target.orgName, status: "done", result: null },
  ]);
  // The source is as it was.
  expect((await getMadeModules(source).list()).map(({ apiName }) => apiName)).toEqual([
    project.apiName,
  ]);
});

it("puts what every organization starts with in the place of the same thing", async () => {
  const [source, target] = [
    (await createTestOrganization()).ctx,
    (await createTestOrganization()).ctx,
  ];
  const ready = (orgId: string) =>
    rows(
      orgId,
      `SELECT t.id AS template, r.id AS rule, r.branches #>> '{0,actions,0,templateId}' AS sends
       FROM email_templates t FULL JOIN workflow_rules r
         ON r.organization_id = t.organization_id
       WHERE coalesce(t.organization_id, r.organization_id) = $1`,
    );
  const [theirs] = await ready(source.orgId);
  expect(theirs?.sends).toBe(theirs?.template);
  const [before] = await ready(target.orgId);
  expect(before?.template).not.toBe(theirs?.template);
  // Twice: the second copy meets what the first one brought.
  for (let round = 0; round < 2; round++) {
    await sendConfiguration(source, (await createTransferKey(target)).key);
    await receive(target);
    const after = await ready(target.orgId);
    expect(after).toHaveLength(1);
    expect(after[0]?.sends).toBe(after[0]?.template);
  }
  expect(
    await rows(target.orgId, "SELECT name FROM path_finders WHERE organization_id = $1"),
  ).toHaveLength(1);
});

it("keeps the profile and role of every member, and matches those of the system", async () => {
  const [source, target] = [await createTestOrganization(), await createTestOrganization()];
  const standard = (await listProfiles(source.ctx)).find(({ kind }) => kind === "standard");
  await cloneProfile(source.ctx, { sourceProfileId: standard?.id ?? "", name: "Sales" });
  const own = (await listProfiles(target.ctx)).find(({ kind }) => kind === "standard");
  await cloneProfile(target.ctx, { sourceProfileId: own?.id ?? "", name: "Unused" });
  const member = await addAccessTestMember(target.ctx, { profile: "standard" });
  const held = () =>
    rows(
      target.ctx.orgId,
      "SELECT user_id, profile_id, role_id FROM member_access WHERE organization_id = $1 ORDER BY 1",
    );
  const before = await held();
  await sendConfiguration(source.ctx, (await createTransferKey(target.ctx)).key);
  await receive(target.ctx);
  expect(await held()).toEqual(before);
  expect((await listProfiles(target.ctx)).map(({ name }) => name).sort()).toEqual(
    [...(await listProfiles(source.ctx)).map(({ name }) => name)].sort(),
  );
  await requireOrgContext(member.headers, target.ctx.orgSlug);
});

it("leaves behind what names a record, and says so", async () => {
  const [source, target] = [
    (await createTestOrganization()).ctx,
    (await createTestOrganization()).ctx,
  ];
  const account = await getRecordService(source).create("Accounts", { Account_Name: "Known" });
  await getAutomationRules().saveWorkflow(source, rule("Everywhere", "Contacts"));
  const named = await getAutomationRules().saveWorkflow(source, rule("One firm", "Contacts"));
  await rows(
    source.orgId,
    `UPDATE workflow_rules SET branches = jsonb_set(branches, '{0,actions,0,note}', '"${account.id}"')
     WHERE organization_id = $1 AND id = '${named.id}' RETURNING id`,
  );
  await sendConfiguration(source, (await createTransferKey(target)).key);
  const preview = (await transferOverview(target)).incoming?.source?.preview;
  expect(preview?.leftOut).toEqual([
    { kind: "workflow_rule", module: "Contacts", name: "One firm" },
  ]);
  await receive(target);
  expect((await getAutomationRules().listWorkflows(target)).map(({ name }) => name)).toEqual([
    "Everywhere",
    "Big Deal Rule",
  ]);
});

it("asks for administrators, a living key and a free place", async () => {
  const [source, target] = [await createTestOrganization(), await createTestOrganization()];
  const plain = await addAccessTestMember(target.ctx, { profile: "standard" });
  for (const work of [
    () => transferOverview(plain.ctx),
    () => createTransferKey(plain.ctx),
    () => cancelTransfer(plain.ctx),
    () => sendConfiguration(plain.ctx, "x"),
    () => receiveConfiguration(plain.ctx, "x"),
  ])
    await expect(work()).rejects.toMatchObject({ code: "permission_denied" });

  // A new key ends the old one, and nobody sends to themselves.
  const first = await createTransferKey(target.ctx);
  const second = await createTransferKey(target.ctx);
  await expect(receiverOfKey(source.ctx, first.key)).rejects.toMatchObject({ code: "validation" });
  await expect(receiverOfKey(target.ctx, second.key)).rejects.toMatchObject({ code: "validation" });
  await rows(
    target.ctx.orgId,
    "UPDATE configuration_transfers SET expires_at = now() WHERE organization_id = $1 RETURNING id",
  );
  await expect(sendConfiguration(source.ctx, second.key)).rejects.toMatchObject({
    code: "validation",
  });

  const third = await createTransferKey(target.ctx);
  await sendConfiguration(source.ctx, third.key);
  await expect(createTransferKey(target.ctx)).rejects.toMatchObject({
    messageKey: "transferPending",
  });
  // The other side sees nothing of the configuration that waits, and cannot start it.
  await expect(receiveConfiguration(source.ctx, "x")).rejects.toMatchObject({ code: "not_found" });
  await expect(receiveConfiguration(target.ctx, "x")).rejects.toMatchObject({ code: "not_found" });
  await cancelTransfer(target.ctx);
  await expect(receive(target.ctx)).rejects.toMatchObject({ code: "not_found" });

  for (let round = 0; round < 3; round++) {
    await sendConfiguration(source.ctx, (await createTransferKey(target.ctx)).key);
    await receive(target.ctx);
  }
  await expect(createTransferKey(target.ctx)).rejects.toMatchObject({
    messageKey: "transferLimit",
  });
});

it("is no business of a sandbox", async () => {
  const org = await createTestOrganization();
  const sandbox = await createSandbox(org.ctx, {
    name: "Trial",
    description: "",
    address: "trial",
    kind: "configuration",
    pages: null,
    modules: [],
    recordLimit: 100,
    userIds: [org.ctx.userId],
  });
  const inside = await requireOrgContext(org.admin.headers, sandbox.slug);
  await expect(createTransferKey(inside)).rejects.toMatchObject({ messageKey: "sandboxOnly" });
  await expect(sendConfiguration(inside, "x")).rejects.toMatchObject({
    messageKey: "sandboxOnly",
  });
});

it("brings the global sets its fields use and puts the ready-made ones back", async () => {
  const [source, target] = [
    (await createTestOrganization()).ctx,
    (await createTestOrganization()).ctx,
  ];
  const [theirs, own] = [getGlobalSetService(source), getGlobalSetService(target)];
  const region = await theirs.create({ name: "Region", values: [{ label: "North" }] });
  const old = await own.create({ name: "Old", values: [{ label: "One" }] });
  const onSet = (name: string, globalSet: string) => ({
    ...fieldBase,
    apiName: name,
    label: name,
    ...{ dataType: "picklist" as const, globalSet, picklist: [] },
  });
  await addTestFields(source, "Leads", [onSet("Region", region)]);
  await addTestFields(target, "Leads", [onSet("Old", old)]);
  const ready = await own.read("Source__s");
  await own.save("Source__s", ready.revision, { name: ready.name, values: [{ label: "Mine" }] });

  const { key } = await createTransferKey(target);
  await sendConfiguration(source, key);
  await receive(target);
  const [field] = (await getRecordService(target).getModule("Leads")).fields.filter(({ apiName }) =>
    ["Region", "Old"].includes(apiName),
  );
  expect(field).toMatchObject({ apiName: "Region", picklist: [{ storedValue: "North" }] });
  expect((await own.list()).map(({ id }) => id)).not.toContain(old);
  expect((await own.read("Source__s")).values).toEqual(ready.values);
});

it("refuses a module that the receiver makes while the copy is starting", async () => {
  const [source, target] = [
    (await createTestOrganization()).ctx,
    (await createTestOrganization()).ctx,
  ];
  await sendConfiguration(source, (await createTransferKey(target)).key);
  const { incoming } = await transferOverview(target);
  let made = "";
  meanwhile.work = async () => {
    meanwhile.work = undefined;
    const names = { singular: "Late", plural: "Lates", profileIds: [] };
    made = (await getMadeModules(target).create(names)).apiName;
  };
  await expect(receiveConfiguration(target, incoming?.source?.sentAt ?? "")).rejects.toMatchObject({
    messageKey: "transferModules",
  });
  expect((await getMadeModules(target).list()).map(({ apiName }) => apiName)).toEqual([made]);
});
