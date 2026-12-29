import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { throughChannel, type WayOut } from "../access/channel";
import { getAccessSnapshot } from "../access/context";
import { outboxReminderMail } from "../activity-automation";
import type { BlobStore } from "../attachments/blob-store";
import {
  createTransferKey,
  receiveConfiguration,
  sendConfiguration,
  transferOverview,
} from "../copy-customization";
import type { CustomizationCommand } from "../customization/commands";
import { CustomizationService } from "../customization/service";
import { fieldBase } from "../customization/test-fields";
import { InMemoryJobQueue } from "../jobs";
import { createMailJobCatalog, createMailOutbox, createMailSendHandler } from "../mail/outbox";
import { createInMemoryMailRepository } from "../mail/repository";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { PARTNER_CONTACT_FIELD, PARTNER_FIELD } from "../records/partners";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { installRecordRestrictions, recordRestrictions } from "../records/restrictions";
import { createSandbox } from "../sandbox";
import { requireOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  addRequest,
  answerPublicPage,
  complianceSettings,
  erasePerson,
  healthSettings,
  limitedAccess,
  makeLink,
  markedHealthFields,
  outgoingFields,
  processingRestrictions,
  recordConsent,
  recordPrivacy,
  recordsOfPerson,
  saveComplianceSettings,
  saveHealthSettings,
  setBasis,
  setStopped,
} from "./index";
import {
  type ComplianceInput,
  type HealthInput,
  NO_COMPLIANCE,
  NO_HEALTH,
  NOT_RESTRICTED,
  type Restriction,
} from "./model";

// Every way out of and into a record whose processing is stopped, and every way out of a field
// that holds health data.

let db: Database;
beforeAll(async () => {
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
  installRecordRestrictions(processingRestrictions);
});
afterAll(async () => {
  installRecordRestrictions(undefined);
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

const { revision: _revision, ...OFF } = NO_COMPLIANCE;
const { revision: _health, ...HEALTH_OFF } = NO_HEALTH;
const settings = async (ctx: OrgContext, changes: Partial<ComplianceInput> = {}) =>
  saveComplianceSettings(
    ctx,
    { ...OFF, enabled: true, modules: ["Leads", "Contacts"], ...changes },
    (await complianceSettings(ctx)).revision,
  );
const health = async (ctx: OrgContext, changes: Partial<HealthInput>) =>
  saveHealthSettings(ctx, { ...HEALTH_OFF, ...changes }, (await healthSettings(ctx)).revision);
const only = (...actions: Restriction[]): ComplianceInput["consent"] => ({
  ...OFF.consent,
  without: "restrict",
  restricted: { ...NOT_RESTRICTED, ...Object.fromEntries(actions.map((name) => [name, true])) },
});

const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    schema: fixtureSchemaCoordinator(),
    access: () => getAccessSnapshot(ctx),
    listMemberIds: async () => [ctx.userId],
  });
/** As rules, journeys and cadences write: for nobody, past every permission. */
const automated = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    system: true,
    source: "automation",
    schema: fixtureSchemaCoordinator(),
    listMemberIds: async () => [ctx.userId],
  });
const lead = (ctx: OrgContext, Last_Name: string, extra: RecordInput = {}) =>
  records(ctx).create("Leads", { Last_Name, Company: "Example", ...extra });
const names = async (ctx: OrgContext) =>
  (await records(ctx).readAll("Leads", { fields: ["Last_Name"] })).map(
    ({ fields }) => fields.Last_Name,
  );
const LOCKED = { code: "record_locked", messageKey: "processingStopped" };
const callWith = (id: string, extra: RecordInput = {}): RecordInput => ({
  Subject: "Follow up",
  Call_Type: "Inbound",
  Call_Start_Time: "2026-01-05T09:00:00Z",
  Call_Duration: "05:00",
  Who_Id: { module: "Leads", id },
  ...extra,
});

async function setup(consent: ComplianceInput["consent"] = { ...OFF.consent, without: "stop" }) {
  const { ctx } = await createTestOrganization();
  await settings(ctx, { consent });
  const silent = await lead(ctx, "Silent", { Email: "silent@example.test" });
  const free = await lead(ctx, "Free", { Email: "free@example.test" });
  await setBasis(ctx, "Leads", [silent.id], "consent");
  await setBasis(ctx, "Leads", [free.id], "contract");
  return { ctx, silent: silent.id, free: free.id };
}

/** A connected mailbox whose provider takes everything. */
async function mail(ctx: OrgContext) {
  const repository = createInMemoryMailRepository();
  await repository.createMailbox({
    organizationId: ctx.orgId,
    id: "box",
    ownerUserId: ctx.userId,
    provider: "google",
    status: "connected",
    credentialRef: "ref",
    lastSyncAt: null,
    lastError: null,
  });
  const queue = new InMemoryJobQueue(createMailJobCatalog());
  const send = vi.fn(async () => ({ status: "accepted" as const, providerMessageId: "1" }));
  const options = {
    repository,
    queue,
    sender: { send },
    recordAddressLookup: { findByAddress: async () => [] },
    canReadRecord: () => true,
  };
  return { repository, queue, send, options };
}

describe("a person without consent", () => {
  it.each<WayOut>(["api", "functions", "external", "export"])(
    "is left out of what leaves through %s, for administrators too",
    async (way) => {
      const { ctx, silent, free } = await setup();
      const note = await records(ctx).create("Notes", {
        Parent_Id: { module: "Leads", id: silent },
        Note_Content: "Private",
      });
      expect((await names(ctx)).sort()).toEqual(["Free", "Silent"]);
      await throughChannel(way, async () => {
        expect(await names(ctx)).toEqual(["Free"]);
        expect((await records(ctx).get("Leads", free)).id).toBe(free);
        await expect(records(ctx).get("Leads", silent)).rejects.toMatchObject(LOCKED);
        await expect(records(ctx).get("Notes", note.id)).rejects.toMatchObject(LOCKED);
        await expect(
          records(ctx).massUpdate("Leads", [free, silent], { City: "x" }),
        ).rejects.toMatchObject(LOCKED);
      });
      // A person who may not see the record learns nothing of its lock.
      const member = await addAccessTestMember(ctx, { profile: "standard" });
      await throughChannel(way, () =>
        expect(records(member.ctx).get("Leads", silent)).rejects.toMatchObject({
          code: "not_found",
        }),
      );
    },
  );

  it("comes back with the consent, and only the chosen ways are closed", async () => {
    const { ctx, silent } = await setup(only("export"));
    await throughChannel("api", async () => {
      expect((await names(ctx)).sort()).toEqual(["Free", "Silent"]);
    });
    await throughChannel("export", async () => expect(await names(ctx)).toEqual(["Free"]));
    // Two ways in one another keep to both limits.
    await throughChannel("export", () =>
      throughChannel("api", async () => expect(await names(ctx)).toEqual(["Free"])),
    );
    await records(ctx).update("Leads", silent, { City: "İzmir" });
    await recordConsent(ctx, "Leads", silent, {
      status: "obtained",
      method: "paper",
      givenOn: "2026-01-02",
      note: "",
      channels: [],
    });
    await throughChannel("export", async () =>
      expect((await names(ctx)).sort()).toEqual(["Free", "Silent"]),
    );
  });

  it("is not changed by automated work either", async () => {
    const { ctx, silent, free } = await setup();
    await expect(automated(ctx).update("Leads", silent, { City: "x" })).rejects.toMatchObject(
      LOCKED,
    );
    await automated(ctx).update("Leads", free, { City: "x" });
    await expect(automated(ctx).create("Calls", callWith(silent))).rejects.toMatchObject({
      messageKey: "callStopped",
    });
  });

  it("gets no call, whoever writes it", async () => {
    const { ctx, silent, free } = await setup(only("call"));
    const refused = { code: "record_locked", messageKey: "callStopped" };
    await expect(records(ctx).create("Calls", callWith(silent))).rejects.toMatchObject(refused);
    const call = await records(ctx).create("Calls", callWith(free));
    await expect(
      records(ctx).update("Calls", call.id, { Who_Id: { module: "Leads", id: silent } }),
    ).rejects.toMatchObject(refused);
    expect((await records(ctx).get("Calls", call.id)).fields.Who_Id).toMatchObject({ id: free });
    // The record itself stays open: only calls are restricted.
    await records(ctx).update("Leads", silent, { City: "x" });
    await records(ctx).create("Tasks", {
      Subject: "Send the letter",
      Who_Id: { module: "Leads", id: silent },
    });
  });

  it("keeps earlier calls, which can change hands but not go on", async () => {
    const { ctx, silent } = await setup({ ...OFF.consent, without: "process" });
    const call = await records(ctx).create("Calls", callWith(silent));
    await settings(ctx, { consent: only("call") });
    await expect(
      records(ctx).update("Calls", call.id, { Description: "Said yes" }),
    ).rejects.toMatchObject({ messageKey: "callStopped" });
    const tag = await records(ctx).tags.createTag("Calls", { name: "Old" });
    await records(ctx).tags.addTags("Calls", call.id, [tag.id]);
    await records(ctx).update("Calls", call.id, { Who_Id: null });
    await records(ctx).update("Calls", call.id, { Description: "Nobody's" });
  });

  it("gets no waiting mail once the consent is withdrawn, and the message says why", async () => {
    const { ctx, silent } = await setup(only("email"));
    const consent = (status: "obtained" | "refused") =>
      recordConsent(ctx, "Leads", silent, {
        status,
        method: "paper",
        givenOn: "2026-01-02",
        note: "",
        channels: [],
      });
    const { repository, options, queue, send } = await mail(ctx);
    const write = (idempotencyKey: string) =>
      createMailOutbox(ctx, options).compose({
        idempotencyKey,
        mailboxId: "box",
        from: { address: "me@example.test" },
        to: [{ address: "silent@example.test" }],
        subject: "Offer",
      });
    const deliver = async () => {
      const [job] = await queue.claim({ workerId: "w", limit: 1, leaseMs: 60_000 });
      if (!job) throw new Error("no job");
      return createMailSendHandler(options).run({
        organizationId: ctx.orgId,
        job,
        fence: { organizationId: ctx.orgId, jobId: job.id, leaseToken: job.leaseToken ?? "" },
        signal: new AbortController().signal,
        checkpoint: async () => {},
      } as never);
    };
    const outcome = (id: string) => repository.findOutboxItem(ctx.orgId, id);
    await expect(write("refused")).rejects.toMatchObject({ messageKey: "mailStopped" });
    expect(await outcome("refused")).toBeUndefined();
    await consent("obtained");
    await write("first");
    await deliver();
    expect(await outcome("first")).toMatchObject({ status: "sent" });
    await write("second");
    await consent("refused");
    await expect(deliver()).rejects.toMatchObject({ failure: { retryable: false } });
    expect(await outcome("second")).toMatchObject({
      status: "failed",
      lastError: "processing_stopped",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("gets no mail, and the refusal names the field of the message", async () => {
    const { ctx } = await setup(only("email"));
    const ask = (to: string[], cc: string[] = []) =>
      recordRestrictions()?.assertMail(ctx, { to, cc });
    await ask(["free@example.test"]);
    await expect(ask(["free@example.test"], [" Silent@Example.test"])).rejects.toMatchObject({
      messageKey: "mailStopped",
      fieldErrors: { cc: [expect.any(String)] },
    });
  });

  it("can still ask, answer, see their data and be erased", async () => {
    const { ctx, silent } = await setup();
    await setStopped(ctx, "Leads", silent, true);
    await addRequest(ctx, "Leads", silent, "access", "");
    const link = await makeLink(ctx, "Leads", silent, {
      purpose: "request",
      types: ["delete"],
      language: "tr",
    });
    expect(await answerPublicPage(link.token, { types: ["delete"], note: "" })).toBe(true);
    const consent = await makeLink(ctx, "Leads", silent, { purpose: "consent", language: "tr" });
    expect(await answerPublicPage(consent.token, { agree: true, channels: [] })).toBe(true);
    expect((await recordsOfPerson(ctx, "Leads", silent)).map(({ id }) => id)).toEqual([silent]);
    expect((await records(ctx).get("Leads", silent)).fields.Email).toBe("silent@example.test");
    expect((await recordPrivacy(ctx, "Leads", silent))?.restricted).toEqual({
      edit: true,
      email: true,
      call: true,
      api: true,
      export: true,
    });
    await erasePerson(ctx, { delete: async () => {} } as unknown as BlobStore, "Leads", silent, {
      block: false,
      expected: 1,
    });
    await expect(records(ctx).get("Leads", silent)).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps every action allowed that settings from before did not know", async () => {
    const { ctx, silent } = await setup(only("edit"));
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE compliance_settings SET consent = consent || jsonb_build_object(
          'restricted', '{"edit": true, "email": true}'::jsonb)
        WHERE organization_id = ${ctx.orgId}`),
    );
    expect((await complianceSettings(ctx)).consent.restricted).toEqual({
      ...NOT_RESTRICTED,
      edit: true,
      email: true,
    });
    await records(ctx).create("Calls", callWith(silent));
    await throughChannel("api", async () => expect(await names(ctx)).toContain("Silent"));
  });
});

/** Changes the fields of a module as the layout editor does. */
async function edit(ctx: OrgContext, command: CustomizationCommand, module = "Leads") {
  const port = fixtureCustomizationPort();
  await new CustomizationService(ctx, port, true).execute(
    module,
    { expectedRevision: port.revision(ctx.orgId, module), command },
    [command.type],
  );
}
const idOf = async (ctx: OrgContext, apiName: string) =>
  (await records(ctx).getModuleProjection("Leads")).fields.find((f) => f.apiName === apiName)
    ?.id as string;
const mark = async (ctx: OrgContext, apiName: string, on = true) =>
  edit(ctx, {
    type: "field.patch",
    fieldId: await idOf(ctx, apiName),
    properties: { health: on },
  });

describe("health data", () => {
  /** A field of the module, one the organization added and a formula that tells it. */
  async function patients() {
    const { ctx } = await createTestOrganization();
    // The modules have to be loaded before their fields are changed.
    await lead(ctx, "Before");
    await edit(ctx, {
      type: "field.create",
      field: { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
    });
    await edit(ctx, {
      type: "field.create",
      field: {
        ...fieldBase,
        apiName: "Told",
        label: "Told",
        dataType: "double",
        readOnly: true,
        massUpdate: false,
        formula: { expression: `\${Pulse} * 2`, blank: "empty" },
      },
    });
    await mark(ctx, "Phone");
    const { id } = await lead(ctx, "Patient", { Pulse: 61, Phone: "555", City: "İzmir" });
    return { ctx, id };
  }
  const HIDDEN = ["Pulse", "Phone", "Told"];
  const seen = async (ctx: OrgContext, id: string) => {
    const { fields } = await records(ctx).get("Leads", id);
    return HIDDEN.filter((name) => fields[name] !== undefined);
  };

  it("has settings of its own that need the permission", async () => {
    const { ctx } = await createTestOrganization();
    expect(await healthSettings(ctx)).toEqual(NO_HEALTH);
    const member = await addAccessTestMember(ctx, { profile: "standard" });
    await expect(health(member.ctx, { enabled: true })).rejects.toMatchObject({
      code: "permission_denied",
    });
    const { settings: saved, before } = await health(ctx, { enabled: true, api: true });
    expect([before.enabled, saved]).toEqual([
      false,
      { ...HEALTH_OFF, enabled: true, api: true, revision: 1 },
    ]);
    await expect(saveHealthSettings(ctx, HEALTH_OFF, 0)).rejects.toMatchObject({
      code: "conflict",
    });
    const other = await createTestOrganization();
    expect(await healthSettings(other.ctx)).toEqual(NO_HEALTH);
  });

  it.each<[keyof HealthInput, WayOut[], WayOut[]]>([
    ["api", ["api"], ["export", "functions", "external"]],
    ["export", ["export"], ["api", "functions", "external"]],
    ["thirdParty", ["functions", "external"], ["api", "export"]],
    ["ownApps", [], ["api", "export", "functions", "external"]],
  ])("is kept back by %s on its own ways only", async (name, closed, open) => {
    const { ctx, id } = await patients();
    // Without the main switch nothing is kept back.
    await health(ctx, { [name]: true });
    for (const way of closed)
      expect(await throughChannel(way, () => seen(ctx, id))).toEqual(HIDDEN);
    await health(ctx, { enabled: true, [name]: true });
    expect(await seen(ctx, id)).toEqual(HIDDEN);
    for (const way of open) expect(await throughChannel(way, () => seen(ctx, id))).toEqual(HIDDEN);
    for (const way of closed) expect(await throughChannel(way, () => seen(ctx, id))).toEqual([]);
  });

  it("cannot be asked for, searched, sorted or written on a closed way", async () => {
    const { ctx, id } = await patients();
    await health(ctx, { enabled: true, api: true });
    const forbidden = { code: "field_forbidden" };
    await throughChannel("api", async () => {
      const service = records(ctx);
      const fields = (await service.getModule("Leads")).fields.map(({ apiName }) => apiName);
      expect(fields).toContain("City");
      expect(fields.filter((name) => HIDDEN.includes(name))).toEqual([]);
      await expect(service.update("Leads", id, { Pulse: 90 })).rejects.toMatchObject(forbidden);
      await expect(lead(ctx, "New", { Pulse: 90 })).rejects.toMatchObject(forbidden);
      for (const field of HIDDEN)
        await expect(
          service.readAll("Leads", {
            fields: ["Last_Name"],
            filters: { field, comparator: "equal", value: 61 },
          }),
        ).rejects.toMatchObject(forbidden);
      const found = await service.search({ text: "555", modules: ["Leads"] } as never);
      expect(JSON.stringify(found)).not.toContain("Patient");
    });
    expect((await records(ctx).get("Leads", id)).fields.Pulse).toBe(61);
  });

  it("is not handed over by automated work", async () => {
    const { ctx, id } = await patients();
    const record = await automated(ctx).get("Leads", id);
    expect(await outgoingFields(ctx, "Leads", record, "external")).toBe(record.fields);
    await health(ctx, { enabled: true, thirdParty: true });
    const sent = await outgoingFields(ctx, "Leads", record, "external");
    expect(sent).toMatchObject({ City: "İzmir", Last_Name: "Patient" });
    expect(HIDDEN.filter((name) => sent && name in sent)).toEqual([]);
    await settings(ctx, { consent: { ...OFF.consent, without: "stop" } });
    await setBasis(ctx, "Leads", [id], "consent");
    expect(await outgoingFields(ctx, "Leads", record, "external")).toBeNull();
  });

  it("stays out of the mail of a reminder, which still arrives", async () => {
    const { ctx } = await createTestOrganization();
    const task = await records(ctx).create("Tasks", { Subject: "Insulin", Owner: ctx.userId });
    const { fields } = await records(ctx).getModuleProjection("Tasks");
    const fieldId = fields.find(({ apiName }) => apiName === "Subject")?.id as string;
    await edit(ctx, { type: "field.patch", fieldId, properties: { health: true } }, "Tasks");
    const { repository, options } = await mail(ctx);
    const remind = (idempotencyKey: string) =>
      outboxReminderMail(options)(ctx, {
        module: "Tasks",
        record: task,
        to: [{ userId: ctx.userId, address: null }],
        idempotencyKey,
        requestedAt: new Date().toISOString(),
      });
    expect(await remind("before")).toBe("queued");
    await health(ctx, { enabled: true, thirdParty: true });
    expect(await remind("after")).toBe("queued");
    const subjectOf = async (id: string) =>
      (await repository.findMessage(ctx.orgId, `${id}-draft`))?.subject;
    expect([await subjectOf("before"), await subjectOf("after")]).toEqual(["Insulin", ""]);
  });

  it("is a mark that can be taken away, on fields that can hold it", async () => {
    const { ctx, id } = await patients();
    await health(ctx, { enabled: true, api: true });
    await mark(ctx, "Phone", false);
    expect(await throughChannel("api", () => seen(ctx, id))).toEqual(["Phone"]);
    await expect(mark(ctx, "Last_Name")).rejects.toMatchObject({ code: "validation" });
    await expect(mark(ctx, "Owner")).rejects.toMatchObject({ code: "validation" });
  });
});

describe("in a sandbox and a copy", () => {
  const partial = async () => {
    const org = await createTestOrganization();
    const { ctx } = org;
    const [ann, bob] = [await lead(ctx, "Ann"), await lead(ctx, "Bob")];
    await edit(ctx, {
      type: "field.create",
      field: { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
    });
    await mark(ctx, "Phone");
    const { slug } = await createSandbox(ctx, {
      name: "Trial",
      description: "",
      address: "trial",
      kind: "partial",
      pages: null,
      modules: ["Leads"],
      recordLimit: 100,
      userIds: [ctx.userId],
    });
    return { ctx, inside: await requireOrgContext(org.admin.headers, slug), ann, bob };
  };
  /** Without the links to partners, which nobody has while PRM is not installed (ADR 0059). */
  const withheld = async (ctx: OrgContext) => {
    const { withheld } = await limitedAccess(
      ctx,
      await getAccessSnapshot(ctx),
      ...(["export", "external", "api"] as const),
    );
    const links = new Set<string>([PARTNER_FIELD, PARTNER_CONTACT_FIELD]);
    return new Set([...(withheld?.get("Leads") ?? [])].filter((name) => !links.has(name)));
  };

  it("keeps production's restrictions for the copied records, as they are now", async () => {
    const { ctx, inside, ann, bob } = await partial();
    expect((await markedHealthFields(inside)).flatMap(({ fields }) => fields)).toHaveLength(2);
    expect(await withheld(inside)).toEqual(new Set());

    // Switched on after the copy was made.
    await settings(ctx, {
      fields: { Leads: { Email: "sensitive" } },
      limits: { export: "all", api: "none", functions: "none" },
    });
    await health(ctx, { enabled: true, export: true });
    expect(await withheld(inside)).toEqual(new Set(["Pulse", "Phone", "Email"]));
    // Neither the mark nor the settings can be taken away inside.
    await mark(inside, "Phone", false);
    expect(await withheld(inside)).toEqual(new Set(["Pulse", "Phone", "Email"]));
    await expect(health(inside, { enabled: false })).rejects.toMatchObject({
      messageKey: "sandboxOnly",
    });
    await expect(settings(inside, { enabled: false })).rejects.toMatchObject({
      messageKey: "sandboxOnly",
    });

    await setStopped(ctx, "Leads", ann.id, true);
    await expect(records(inside).update("Leads", ann.id, { Company: "New" })).rejects.toMatchObject(
      { messageKey: "processingStopped" },
    );
    await records(inside).update("Leads", bob.id, { Company: "New" });
  });

  it("takes the marks along to another organization, and no settings", async () => {
    const { ctx } = await partial();
    await health(ctx, { enabled: true, export: true });
    const { ctx: target } = await createTestOrganization();
    await sendConfiguration(ctx, (await createTransferKey(target)).key);
    const { incoming } = await transferOverview(target);
    await receiveConfiguration(target, incoming?.source?.sentAt ?? "");
    expect(
      (await markedHealthFields(target)).flatMap(({ fields }) => fields.map((f) => f.apiName)),
    ).toEqual(expect.arrayContaining(["Phone", "Pulse"]));
    expect(await healthSettings(target)).toEqual(NO_HEALTH);
    await health(target, { enabled: true, export: true });
    expect(await withheld(target)).toEqual(new Set(["Pulse", "Phone"]));
  });
});
