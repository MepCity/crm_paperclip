import { randomUUID } from "node:crypto";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAccessSnapshot } from "../access/context";
import type { BlobKey, BlobStore } from "../attachments/blob-store";
import { createPostgresMailRepository } from "../mail/postgres-repository";
import { hashToken } from "../portals/auth/tokens";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests, readyStore } from "../records/fixture/open-store";
import { recordStoreOf } from "../records/fixture/people";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { installRecordRestrictions } from "../records/restrictions";
import { createSandbox } from "../sandbox";
import { setOrganizationTimeZone, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { createPostgresTransferStore } from "../transfer/postgres-store";
import {
  addRequest,
  addressesWithoutMail,
  answerPublicPage,
  closeRequest,
  complianceOverview,
  complianceSettings,
  erasedAddresses,
  erasePerson,
  limitedAccess,
  makeLink,
  overviewRecords,
  previewErase,
  processingRestrictions,
  publicPage,
  recordConsent,
  recordPrivacy,
  saveComplianceSettings,
  setBasis,
  setStopped,
} from "./index";
import { type ComplianceInput, NO_COMPLIANCE, NOT_RESTRICTED } from "./model";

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
const input = (changes: Partial<ComplianceInput> = {}): ComplianceInput => ({
  ...OFF,
  enabled: true,
  modules: ["Leads", "Contacts"],
  ...changes,
});
const settings = async (ctx: OrgContext, changes?: Partial<ComplianceInput>) =>
  saveComplianceSettings(ctx, input(changes), (await complianceSettings(ctx)).revision);

const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, {
    access: () => getAccessSnapshot(ctx),
    listMemberIds: async () => [ctx.userId],
  });
const lead = (ctx: OrgContext, Last_Name: string, extra: Record<string, unknown> = {}) =>
  records(ctx).create("Leads", { Last_Name, Company: "Example", ...extra } as never);

const setup = async (changes?: Partial<ComplianceInput>) => {
  const { ctx } = await createTestOrganization();
  await settings(ctx, changes);
  return ctx;
};
const rows = async (ctx: OrgContext, query: ReturnType<typeof sql>) =>
  (await withOrg(ctx, (tx) => tx.execute(query))).rows;
const stored = async (ctx: OrgContext) =>
  JSON.stringify(
    await rows(
      ctx,
      sql`SELECT kind, module, data FROM record_store_entries WHERE organization_id = ${ctx.orgId}`,
    ),
  );

const deletedBlobs: string[] = [];
const blobs = {
  delete: async ({ attachmentId }: BlobKey) => void deletedBlobs.push(attachmentId),
} as unknown as BlobStore;

describe("settings", () => {
  it("are kept from everybody without the permission", async () => {
    const ctx = await setup();
    const member = await addAccessTestMember(ctx, { profile: "standard" });
    await expect(settings(member.ctx)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(complianceOverview(member.ctx)).rejects.toMatchObject({
      code: "permission_denied",
    });
  });

  it("refuse marks beyond the limit and fields that cannot be marked", async () => {
    const ctx = await setup({ fields: { Leads: { Last_Name: "normal", Phone: "sensitive" } } });
    expect((await complianceSettings(ctx)).fields).toEqual({ Leads: { Phone: "sensitive" } });
    await expect(settings(ctx, { modules: ["Deals"] })).rejects.toMatchObject({
      fieldErrors: { modules: ["module"] },
    });
    await expect(saveComplianceSettings(ctx, input(), 0)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("take limited fields out of a channel, for administrators too", async () => {
    const ctx = await setup({
      fields: { Leads: { Phone: "sensitive", Mobile: "normal" } },
      limits: { export: "sensitive", api: "all", functions: "none" },
    });
    const made = await lead(ctx, "Limited", { Phone: "+90 555 000 00 01", Mobile: "0555" });
    const through = async (channel: "export" | "api" | "functions") => {
      const service = createFixtureRecordService(ctx, {
        access: async () => limitedAccess(ctx, await getAccessSnapshot(ctx), channel),
        listMemberIds: async () => [ctx.userId],
      });
      return { service, fields: (await service.get("Leads", made.id)).fields };
    };
    const file = await through("export");
    expect(file.fields).not.toHaveProperty("Phone");
    expect(file.fields.Mobile).toBe("0555");
    const api = await through("api");
    expect(api.fields).not.toHaveProperty("Mobile");
    await expect(api.service.update("Leads", made.id, { Phone: "1" })).rejects.toMatchObject({
      code: "field_forbidden",
    });
    expect(
      (await api.service.getModule("Leads")).fields.map((field) => field.apiName),
    ).not.toContain("Phone");
    expect((await through("functions")).fields.Phone).toBe("+90 555 000 00 01");
  });
});

describe("consent", () => {
  it("is asked with a link, answered once and shared by records with one address", async () => {
    const ctx = await setup();
    const one = await lead(ctx, "Asked", { Email: "Asked@Example.test" });
    const two = await lead(ctx, "Twin", { Email: "asked@example.test" });
    await setBasis(ctx, "Leads", [one.id, two.id], "consent");
    expect((await recordPrivacy(ctx, "Leads", one.id))?.consent.state).toBe("pending");
    const { token } = await makeLink(ctx, "Leads", one.id, { purpose: "consent", language: "tr" });
    expect(token).toHaveLength(43);
    const keys = await rows(
      ctx,
      sql`SELECT key_hash FROM public_endpoint_keys WHERE organization_id = ${ctx.orgId}`,
    );
    expect(keys).toEqual([{ key_hash: hashToken(token) }]);
    expect((await recordPrivacy(ctx, "Leads", two.id))?.consent.state).toBe("waiting");

    const page = await publicPage(token, "visitor");
    expect(page).toMatchObject({ purpose: "consent", language: "tr" });
    expect(JSON.stringify(page)).not.toMatch(/asked|twin/i);
    expect(await answerPublicPage(token, { agree: true, channels: ["phone", "survey"] })).toBe(
      true,
    );
    expect((await recordPrivacy(ctx, "Leads", two.id))?.consent).toMatchObject({
      state: "obtained",
      method: "link",
      channels: ["phone"],
      shared: true,
    });
    // Answered, unknown and malformed links are told apart by nobody.
    expect(await publicPage(token, "visitor")).toBeNull();
    expect(await answerPublicPage(token, { agree: false, channels: [] })).toBe(false);
    expect(await publicPage("x".repeat(43), "visitor")).toBeNull();
    expect(await publicPage("short", "visitor")).toBeNull();
    const kinds = (await recordPrivacy(ctx, "Leads", one.id))?.history.map((event) => event.kind);
    expect(kinds).toEqual(["consent_given", "consent_asked", "basis"]);
  });

  it("is given on the day it has in the zone of the organization", async () => {
    const ctx = await setup();
    for (const [timeZone, now, day] of [
      ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11"],
      ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10"],
    ] as const) {
      await setOrganizationTimeZone(ctx, { timeZone });
      const { id } = await lead(ctx, timeZone, { Email: `${randomUUID()}@example.test` });
      await setBasis(ctx, "Leads", [id], "consent");
      const { token } = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "en" });
      const answer = { agree: true, channels: ["phone"] };
      expect(await answerPublicPage(token, answer, new Date(now))).toBe(true);
      expect((await recordPrivacy(ctx, "Leads", id))?.consent.givenOn).toBe(day);
    }
  });

  it("stops working after its time, and a newer link replaces an older one", async () => {
    const ctx = await setup();
    const { id } = await lead(ctx, "Late", { Email: "late@example.test" });
    await setBasis(ctx, "Leads", [id], "consent");
    const first = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "en" });
    const { token } = await makeLink(ctx, "Leads", id, { purpose: "consent", language: "en" });
    expect(await publicPage(first.token, "v")).toBeNull();
    expect(await publicPage(token, "v")).not.toBeNull();
    await rows(
      ctx,
      sql`UPDATE compliance_links SET expires_at = now() WHERE organization_id = ${ctx.orgId}`,
    );
    await rows(
      ctx,
      sql`UPDATE compliance_consents SET expires_at = now() WHERE organization_id = ${ctx.orgId}`,
    );
    expect(await publicPage(token, "v")).toBeNull();
    expect(await answerPublicPage(token, { agree: true, channels: [] })).toBe(false);
    expect((await recordPrivacy(ctx, "Leads", id))?.consent.state).toBe("not_responded");
  });

  it("runs out when the settings give it an end", async () => {
    const ctx = await setup({ consent: { ...OFF.consent, validMonths: 1 } });
    const { id } = await lead(ctx, "Old");
    await setBasis(ctx, "Leads", [id], "consent");
    const given = { method: "paper", note: "", channels: [] } as const;
    await recordConsent(ctx, "Leads", id, { ...given, status: "obtained", givenOn: "2020-01-31" });
    expect((await recordPrivacy(ctx, "Leads", id))?.consent).toMatchObject({
      state: "expired",
      shared: false,
    });
  });

  it("restricts editing and mail as the settings say while it is missing", async () => {
    const ctx = await setup({
      consent: {
        ...OFF.consent,
        without: "restrict",
        restricted: { ...NOT_RESTRICTED, edit: true, email: true },
      },
    });
    const { id } = await lead(ctx, "Silent", { Email: "silent@example.test" });
    const other = await lead(ctx, "Contracted", { Email: "contract@example.test" });
    await setBasis(ctx, "Leads", [id], "consent");
    await setBasis(ctx, "Leads", [other.id], "contract");
    await expect(records(ctx).update("Leads", id, { City: "İzmir" })).rejects.toMatchObject({
      code: "record_locked",
      messageKey: "processingStopped",
    });
    await records(ctx).update("Leads", other.id, { City: "İzmir" });
    expect(
      await addressesWithoutMail(ctx, ["Silent@example.test", "contract@example.test"]),
    ).toEqual(["silent@example.test"]);
    await recordConsent(ctx, "Leads", id, {
      status: "obtained",
      method: "call",
      givenOn: "2026-01-02",
      note: "",
      channels: ["email"],
    });
    await records(ctx).update("Leads", id, { City: "İzmir" });
    await settings(ctx, { enabled: false });
    expect(await recordPrivacy(ctx, "Leads", id)).toBeNull();
  });
});

describe("requests and the lock", () => {
  it("come by hand and by link, once each while open", async () => {
    const ctx = await setup();
    const { id } = await lead(ctx, "Asks", { Email: "asks@example.test" });
    await addRequest(ctx, "Leads", id, "access", "By phone");
    await expect(addRequest(ctx, "Leads", id, "access")).rejects.toMatchObject({
      messageKey: "requestOpen",
    });
    const { token } = await makeLink(ctx, "Leads", id, {
      purpose: "request",
      types: ["export", "stop", "access"],
      language: "en",
    });
    // A kind that was not offered is not taken.
    expect(await answerPublicPage(token, { types: ["delete"], note: "" })).toBe(false);
    expect(await answerPublicPage(token, { types: ["stop", "access"], note: "Please" })).toBe(true);
    const { requests } = await complianceOverview(ctx);
    expect(requests.map(({ type, via, name }) => [type, via, name])).toEqual([
      ["access", "manual", "Asks"],
      ["stop", "link", "Asks"],
    ]);
    await closeRequest(ctx, requests[0]?.id ?? "");
    await setStopped(ctx, "Leads", id, true);
    expect((await complianceOverview(ctx)).requests).toEqual([]);
    expect((await overviewRecords(ctx, "Leads", { stopped: true })).records).toEqual([
      { id, name: "Asks" },
    ]);
    await expect(records(ctx).update("Leads", id, { City: "x" })).rejects.toMatchObject({
      code: "record_locked",
    });
    await expect(records(ctx).delete("Leads", [id])).rejects.toMatchObject({
      code: "record_locked",
    });
    await setStopped(ctx, "Leads", id, false);
    await records(ctx).update("Leads", id, { City: "x" });
  });

  it("belong to one organization, and the lock to its manager", async () => {
    const ctx = await setup();
    const other = await setup();
    const { id } = await lead(ctx, "Mine");
    await addRequest(ctx, "Leads", id, "export");
    const [request] = (await complianceOverview(ctx)).requests;
    await expect(closeRequest(other, request?.id ?? "")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(recordPrivacy(other, "Leads", id)).rejects.toMatchObject({ code: "not_found" });
    expect((await complianceOverview(other)).requests).toEqual([]);
    const member = await addAccessTestMember(ctx, { profile: "standard" });
    await expect(setStopped(member.ctx, "Leads", id, true)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(previewErase(member.ctx, "Leads", id)).rejects.toMatchObject({
      code: "permission_denied",
    });
  });
});

describe("erasing a person", () => {
  it("leaves the person readable nowhere and the other records whole", async () => {
    const ctx = await setup();
    const service = records(ctx);
    const secret = "Zeynep Silinecek";
    const email = "zeynep.silinecek@example.test";
    const person = await service.create("Contacts", {
      First_Name: "Zeynep",
      Last_Name: "Silinecek",
      Email: email,
      Phone: "+90 555 123 45 67",
    } as never);
    await service.update("Contacts", person.id, { Description: "Private words" } as never);
    const twin = await lead(ctx, "Silinecek", { First_Name: "Zeynep", Email: email });
    await service.delete("Leads", [twin.id]);
    const account = await service.create("Accounts", { Account_Name: "Firm" } as never);
    const deal = await service.create("Deals", {
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: "Big deal",
      Stage: "Qualification",
      Closing_Date: "2027-01-01",
      Contact_Name: { module: "Contacts", id: person.id },
    } as never);
    const task = await service.create("Tasks", {
      Subject: `Call ${secret}`,
      Who_Id: { module: "Contacts", id: person.id },
    } as never);
    const note = await service.create("Notes", {
      Note_Title: "About",
      Note_Content: "A private note",
      Parent_Id: { module: "Contacts", id: person.id },
    } as never);
    await recordConsent(ctx, "Contacts", person.id, {
      status: "obtained",
      method: "email",
      givenOn: "2026-01-02",
      note: `${secret} agreed`,
      channels: [],
    });
    await addRequest(ctx, "Contacts", person.id, "delete", `From ${email}`);
    const { token } = await makeLink(ctx, "Contacts", person.id, {
      purpose: "consent",
      language: "tr",
    });
    await rows(
      ctx,
      sql`INSERT INTO audit_log (organization_id, occurred_at, actor_id, area, action, module, target_id, target_name)
        VALUES (${ctx.orgId}, now(), 'x', 'recycle_bin', 'purged', 'Contacts', ${person.id}, ${secret})`,
    );
    await rows(
      ctx,
      sql`INSERT INTO recent_items (organization_id, user_id, module, record_id)
        VALUES (${ctx.orgId}, 'x', 'Contacts', ${person.id})`,
    );
    await rows(
      ctx,
      sql`INSERT INTO sticky_notes (organization_id, user_id, body, plain, color, x, y, width, height)
        SELECT ${ctx.orgId}, ${ctx.userId}, t, t, 'yellow', 0, 0, 260, 220
        FROM unnest(ARRAY[${`Ask ${secret}`}, ${`Write to ${email}`}, 'Buy milk']) AS t`,
    );
    await rows(
      ctx,
      sql`INSERT INTO audit_log (organization_id, occurred_at, actor_id, area, action, module, target_id, target_name)
        VALUES (${ctx.orgId}, now(), 'x', 'record', 'created', 'Tasks', ${task.id}, ${`Call ${secret}`})`,
    );
    await rows(
      ctx,
      sql`INSERT INTO signals (organization_id, source, dedupe_key, record_module, record_id, message)
        VALUES (${ctx.orgId}, 'x', 'about', 'Contacts', ${person.id}, ${`${secret} called`}),
          (${ctx.orgId}, 'x', 'text', 'Accounts', ${account.id}, ${`Mail from ${email}`}),
          (${ctx.orgId}, 'x', 'other', 'Accounts', ${account.id}, 'Something else')`,
    );
    await rows(
      ctx,
      sql`WITH c AS (INSERT INTO circuits (organization_id, name, draft, created_by, updated_by)
          VALUES (${ctx.orgId}, 'C', '{}', 'x', 'x') RETURNING id),
        r AS (INSERT INTO circuit_runs
            (organization_id, circuit_id, name, definition, source, user_id, input, allowed)
          SELECT ${ctx.orgId}, c.id, v.name, '{}', 'manual', 'x', v.input::jsonb, 10
          FROM c, (VALUES ('input', ${JSON.stringify({ id: person.id, Last: secret })}),
            ('step', '{}'), ('other', '{}')) AS v(name, input) RETURNING id, name)
        INSERT INTO circuit_steps (organization_id, run_id, number, state_id, input)
          SELECT ${ctx.orgId}, id, 1, 's', ${JSON.stringify({ mail: email })}::jsonb
          FROM r WHERE name = 'step'`,
    );
    const store = await recordStoreOf(ctx);
    await store.transact(() => {
      store.locks = new Map(store.locks).set(`Contacts/${person.id}`, {
        source: "manual",
        by: "x",
        reason: `${secret} signed`,
        time: "2026-01-02T00:00:00Z",
      });
    });
    expect(await stored(ctx)).toContain(email);
    expect(await stored(ctx)).toContain(`${secret} signed`);

    const preview = await previewErase(ctx, "Contacts", person.id);
    expect(preview).toMatchObject({ activities: 1, canBlock: true });
    expect(preview.people.map(({ module, deleted }) => [module, deleted])).toEqual([
      ["Contacts", false],
      ["Leads", true],
    ]);
    await expect(
      erasePerson(ctx, blobs, "Contacts", person.id, { block: true, expected: 1 }),
    ).rejects.toMatchObject({ messageKey: "eraseChanged" });
    const result = await erasePerson(ctx, blobs, "Contacts", person.id, {
      block: true,
      expected: 2,
    });
    expect(result).toMatchObject({ records: 2, notes: 1, unlinked: 2, filesLeft: 0 });
    expect(result.mentions).toEqual([{ module: "Tasks", id: task.id, name: `Call ${secret}` }]);

    // The free text of the task is the one place left, and the administrator was told.
    await service.update("Tasks", task.id, { Subject: "Call" } as never);
    const erased = (await stored(ctx)).replaceAll(`Call ${secret}`, "");
    for (const word of [secret, email, "Private words", "A private note", "555 123 45 67"])
      expect(erased).not.toContain(word);
    for (const ref of [person, note, twin])
      expect(erased).not.toMatch(new RegExp(`"id":\\s*"${ref.id}"`));
    const { rows: tables } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT row_to_json(a)::text AS t FROM audit_log a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM compliance_history a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM compliance_requests a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM compliance_consents a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM compliance_links a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM compliance_erasures a WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT row_to_json(a)::text FROM recent_items a WHERE organization_id = ${ctx.orgId}`),
    );
    const { rows: runs } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT dedupe_key AS k FROM signals WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT name FROM circuit_runs WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT plain FROM sticky_notes WHERE organization_id = ${ctx.orgId}`),
    );
    expect(runs.map((row) => row.k)).toEqual(["other", "other", "Buy milk"]);
    expect(tables).toHaveLength(3);
    expect(JSON.stringify(tables)).not.toMatch(/zeynep|silinecek/i);
    expect(await publicPage(token, "v")).toBeNull();

    await expect(service.get("Contacts", person.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await service.get("Deals", deal.id)).fields.Contact_Name ?? null).toBeNull();
    expect((await service.get("Tasks", task.id)).fields.Who_Id ?? null).toBeNull();
    expect((await service.recycleBin.list()).entries).toEqual([]);
    const story = await createFixtureRecordHistoryService(ctx, {
      access: () => getAccessSnapshot(ctx),
    }).list("Deals", deal.id, { perPage: 50 });
    expect(story.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(story)).not.toMatch(/zeynep|silinecek/i);

    expect(await erasedAddresses(ctx, [email.toUpperCase(), "other@example.test"])).toEqual(
      new Set([email]),
    );
    expect((await complianceOverview(ctx)).erasures).toMatchObject([
      { records: 2, blocked: true, erasedBy: ctx.userId },
    ]);
    // The state read again from the database is the same.
    forgetRecordStoresForTests();
    await expect(service.get("Leads", twin.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await service.get("Deals", deal.id)).fields.Deal_Name).toBe("Big deal");
  });

  it("takes the person out of the history of imports and exports, and every file with it", async () => {
    const ctx = await setup();
    const other = await setup();
    const service = records(ctx);
    const email = "kemal.silinecek@example.test";
    const person = await service.create("Contacts", {
      First_Name: "Kemal",
      Last_Name: "Silinecek",
      Email: email,
    } as never);
    const history = createPostgresTransferStore();
    const base = (userId: string) => ({
      id: randomUUID(),
      createdBy: { id: userId, name: "" },
      createdAt: new Date().toISOString(),
      status: "running" as const,
    });
    const later = new Date(Date.now() + 60_000);
    const imported = async (fileName: string) => {
      const job = {
        ...base(ctx.userId),
        module: "Contacts" as const,
        fileName,
        counts: { created: 2, updated: 0, skipped: 0, errors: 0 },
        undoable: true,
        rows: [],
      };
      await history.addImport(ctx, job, later);
      await history.prepareImport(ctx, { ...job, status: "completed" }, [person.id, "42"]);
      await history.completeImport(ctx, job.id);
      return job.id;
    };
    const exported = async (org: OrgContext, finish = true) => {
      const job = {
        ...base(org.userId),
        module: "Deals" as const,
        fileName: "Deals.csv",
        scope: { kind: "selected" as const, count: 2 },
        request: { ids: [person.id, "42"], fields: "all" as const },
        rowCount: 0,
        file: "none" as const,
      };
      await history.addExport(org, job, ["Deal_Name"], later);
      if (finish) await history.completeExport(org, job.id, { rowCount: 2, bytes: 1 }, 100);
      return job.id;
    };
    const named = await imported("kemal silinecek.csv");
    const plain = await imported("contacts.csv");
    const done = await exported(ctx);
    const running = await exported(ctx, false);
    const foreign = await exported(other);

    await erasePerson(ctx, blobs, "Contacts", person.id, { block: false, expected: 1 });

    const query = { now: new Date(), since: new Date(0) };
    expect((await history.import(ctx, named, query))?.job.fileName).toBe("—");
    expect((await history.import(ctx, plain, query))?.job.fileName).toBe("contacts.csv");
    expect(await history.claimUndo(ctx, plain, new Date(), later)).toEqual(["42"]);
    expect((await history.export(ctx, done, query))?.job).toMatchObject({
      status: "completed",
      file: "erased",
      request: { ids: ["42"], fields: "all" },
    });
    expect((await history.export(ctx, running, query))?.job).toMatchObject({
      status: "failed",
      code: "erased",
    });
    expect(await history.completeExport(ctx, running, { rowCount: 1, bytes: 1 }, 100)).toBeNull();
    expect((await history.export(other, foreign, query))?.job.file).toBe("stored");
  });

  it("erases the person in every sandbox too", async () => {
    const ctx = await setup();
    const contact = await records(ctx).create("Contacts", {
      Last_Name: "Sandvik",
      Email: "sandvik@example.test",
    });
    const base = {
      description: "",
      pages: null,
      recordLimit: 100,
      userIds: [ctx.userId],
    };
    for (const kind of ["partial", "configuration"] as const)
      await createSandbox(ctx, {
        ...base,
        name: kind,
        address: kind,
        kind,
        modules: kind === "partial" ? ["Contacts"] : [],
      });
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT copy_id FROM sandboxes WHERE organization_id = ${ctx.orgId}`),
    );
    const [one, two] = rows.map((row) => ({ ...ctx, orgId: String(row.copy_id) }));
    if (!one || !two) throw new Error("no sandboxes");
    // Entered in the sandbox itself: another record with the same address.
    await records(two).create("Leads", {
      Last_Name: "Other",
      Company: "C",
      Email: "sandvik@example.test",
    });
    const texts = async () => (await stored(one)) + (await stored(two));
    expect(await texts()).toContain("Sandvik");
    expect(await texts()).toContain(contact.id);
    await erasePerson(ctx, blobs, "Contacts", contact.id, { block: true, expected: 1 });
    for (const word of ["Sandvik", "sandvik@example.test", contact.id])
      expect(await texts()).not.toContain(word);
  });

  it("takes the person's messages, their text and files out of every mailbox", async () => {
    const ctx = await setup();
    const email = `${randomUUID()}@example.test`;
    const person = await lead(ctx, "Kemal Silinecek", { Email: email });
    const mail = createPostgresMailRepository();
    const box = { organizationId: ctx.orgId, mailboxId: "box" };
    await mail.createMailbox({
      organizationId: ctx.orgId,
      id: "box",
      ownerUserId: ctx.userId,
      provider: "google",
      status: "connected",
      credentialRef: null,
      lastSyncAt: null,
      lastError: null,
    });
    const add = async (id: string, to: string, body: string) => {
      await mail.upsertMessage({
        ...box,
        id,
        threadId: null,
        providerMessageKey: id,
        messageIdHeader: null,
        inReplyTo: null,
        references: [],
        subject: "Subject",
        from: [{ address: "me@example.test" }],
        to: [{ address: to }],
        cc: [],
        bcc: [],
        sentAt: null,
        receivedAt: null,
        folder: "draft",
        summary: "",
        bodyRef: body,
      });
      await mail.putBody(ctx.orgId, "box", body, { body: `Hello ${body}` });
    };
    await add("addressed", email.toUpperCase(), "one");
    await add("mentioned", "you@example.test", `about ${email}`);
    await add("linked", "you@example.test", "shared");
    await add("other", "you@example.test", "shared");
    await mail.putLink({
      organizationId: ctx.orgId,
      messageId: "linked",
      module: "leads",
      recordId: person.id,
      source: "manual",
      ambiguous: false,
    });
    await mail.putOutboxItem({
      ...box,
      id: "waiting",
      messageId: "addressed",
      status: "queued",
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
      scheduledAt: "2099-01-01T00:00:00Z",
    });
    const blob = randomUUID();
    await rows(
      ctx,
      sql`WITH b AS (INSERT INTO content_blobs (organization_id, id, state)
          VALUES (${ctx.orgId}, ${blob}, 'pending') RETURNING organization_id, id)
        SELECT id FROM b`,
    );
    await rows(
      ctx,
      sql`INSERT INTO mail_attachments (organization_id, id, message_id, position, name, size,
          content_type, storage, blob_ref, blob_id)
        VALUES (${ctx.orgId}, 'file', 'linked', 1, 'a.txt', 1, 'text/plain', 'stored', 'x', ${blob})`,
    );

    await rows(
      ctx,
      sql`WITH m AS (INSERT INTO mass_mails (organization_id, module, template_name, mailbox_id,
            status, scheduled_at, created_by)
          VALUES (${ctx.orgId}, 'Leads', 'News', 'box', 'sent', now(), ${ctx.userId}) RETURNING id)
        INSERT INTO mass_mail_recipients (organization_id, mass_mail_id, position, record_id, state)
        SELECT ${ctx.orgId}, m.id, x.position, x.id, 'waiting' FROM m,
          (VALUES (1, ${person.id}), (2, 'other')) AS x(position, id) RETURNING position`,
    );
    await rows(
      ctx,
      sql`WITH m AS (INSERT INTO macro_runs (organization_id, macro_name, module, actions, run_by,
            lent_by, status)
          VALUES (${ctx.orgId}, 'Call', 'Leads', '[]', ${ctx.userId}, ${ctx.userId}, 'done')
          RETURNING id)
        INSERT INTO macro_run_records (organization_id, run_id, position, record_id)
        SELECT ${ctx.orgId}, m.id, x.position, x.id FROM m,
          (VALUES (1, ${person.id}), (2, 'other')) AS x(position, id) RETURNING position`,
    );

    await erasePerson(ctx, blobs, "Leads", person.id, { block: false, expected: 1 });
    // The place in the results stays, the person does not.
    for (const table of ["mass_mail_recipients", "macro_run_records"])
      expect(
        await rows(
          ctx,
          sql`SELECT position, record_id FROM ${sql.identifier(table)}
            WHERE organization_id = ${ctx.orgId} ORDER BY position`,
        ),
        table,
      ).toEqual([
        { position: 1, record_id: null },
        { position: 2, record_id: "other" },
      ]);
    const left = await rows(
      ctx,
      sql`SELECT 'message ' || id AS name FROM mail_messages WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT 'body ' || ref FROM mail_bodies WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT 'outbox ' || id FROM mail_outbox WHERE organization_id = ${ctx.orgId}
        ORDER BY 1`,
    );
    // The text two messages had in common stays for the one that stays.
    expect(left).toEqual([{ name: "body shared" }, { name: "message other" }]);
    expect(deletedBlobs).toContain(blob);
  });

  it("knows a person by every address of the record", async () => {
    const ctx = await setup();
    const address = (name: string) => `${name}-${randomUUID()}@example.test`;
    const [first, second, shared] = [address("a"), address("b"), address("c")];
    const person = await records(ctx).create("Contacts", {
      Last_Name: "Silinecek",
      Email: first,
      Secondary_Email: second.toUpperCase(),
    });
    // The second address of one person can be the first of somebody who stays.
    const twin = await lead(ctx, "Silinecek", { Email: first, Secondary_Email: shared });
    const stays = await lead(ctx, "Kalan", { Email: shared });
    await setStopped(ctx, "Contacts", person.id, true);
    expect(await addressesWithoutMail(ctx, [second, shared])).toEqual([second]);

    const feed = (body?: string) => sql`INSERT INTO feed_posts
      (organization_id, author_user_id, body) VALUES (${ctx.orgId}, ${ctx.userId}, ${body})
      RETURNING body`;
    for (const email of [second, shared]) await rows(ctx, feed(`Write to ${email}`));
    await erasePerson(ctx, blobs, "Contacts", person.id, { block: true, expected: 2 });
    expect(
      await rows(ctx, sql`SELECT body FROM feed_posts WHERE organization_id = ${ctx.orgId}`),
    ).toEqual([{ body: `Write to ${shared}` }]);
    expect(await erasedAddresses(ctx, [first, second, shared])).toEqual(new Set([first, second]));
    expect(await stored(ctx)).toContain(stays.id);
    expect(await stored(ctx)).not.toContain(twin.id);
  });

  it("takes the person out of what repeats, chats and what a web form noted", async () => {
    const ctx = await setup();
    const email = `${randomUUID()}@example.test`;
    const person = await lead(ctx, "Tekrar Silinecek", { Email: email });
    const template = {
      Subject: "Weekly call",
      Who_Id: { module: "Leads", id: person.id, name: "Tekrar Silinecek" },
      Participants: [
        { type: "email", id: email, email },
        { type: "user", id: ctx.userId },
      ],
    };
    await rows(
      ctx,
      sql`INSERT INTO activity_series (organization_id, record_module, rule, starts_at_wall, template)
        VALUES (${ctx.orgId}, 'Events', 'FREQ=WEEKLY', '2026-01-05T09:00',
          ${JSON.stringify(template)}::jsonb) RETURNING id`,
    );
    const [chat] = await rows(
      ctx,
      sql`INSERT INTO chat_conversations (organization_id, kind, name, visibility, created_by)
        VALUES (${ctx.orgId}, 'channel', 'All', 'public', ${ctx.userId}) RETURNING id`,
    );
    for (const [index, body] of [`Ask ${email.toUpperCase()}`, "Lunch?"].entries())
      await rows(
        ctx,
        sql`INSERT INTO chat_messages (organization_id, conversation_id, seq, author_user_id, body)
          VALUES (${ctx.orgId}, ${chat?.id}, ${index + 1}, ${ctx.userId}, ${body}) RETURNING id`,
      );
    await rows(
      ctx,
      sql`WITH form AS (
        INSERT INTO webforms (organization_id, name, module, created_by, updated_by)
        VALUES (${ctx.orgId}, 'F', 'Leads', ${ctx.userId}, ${ctx.userId}) RETURNING id
      ), version AS (
        INSERT INTO webform_versions (organization_id, form_id, number)
        SELECT ${ctx.orgId}, id, 1 FROM form RETURNING id, form_id
      ) INSERT INTO webform_submissions (organization_id, form_id, version_id, location, outcome,
          record_module, record_id, payload, attribution, client_hash)
        SELECT ${ctx.orgId}, form_id, id, '', 'accepted', 'Leads', ${person.id},
          '{"Last_Name":"Tekrar Silinecek"}'::jsonb, '{"gclid":"click"}'::jsonb, 'x'
        FROM version RETURNING id`,
    );
    await erasePerson(ctx, blobs, "Leads", person.id, { block: false, expected: 1 });
    expect(
      await rows(
        ctx,
        sql`SELECT payload, attribution FROM webform_submissions
        WHERE organization_id = ${ctx.orgId}`,
      ),
    ).toEqual([{ payload: null, attribution: null }]);
    expect(
      await rows(
        ctx,
        sql`SELECT template FROM activity_series WHERE organization_id = ${ctx.orgId}`,
      ),
    ).toEqual([
      {
        template: { Subject: "Weekly call", Participants: [{ type: "user", id: ctx.userId }] },
      },
    ]);
    expect(
      await rows(
        ctx,
        sql`SELECT body, deleted_at IS NOT NULL AS gone FROM chat_messages
          WHERE organization_id = ${ctx.orgId} ORDER BY seq`,
      ),
    ).toEqual([
      { body: "", gone: true },
      { body: "Lunch?", gone: false },
    ]);
  });

  it("changes nothing in another organization with the same person", async () => {
    const [a, b] = [await setup(), await setup()];
    const email = `${randomUUID()}@example.test`;
    const [one, two] = [
      await lead(a, "Shared", { Email: email }),
      await lead(b, "Shared", { Email: email }),
    ];
    await setBasis(b, "Leads", [two.id], "consent");
    await recordConsent(b, "Leads", two.id, {
      status: "obtained",
      method: "email",
      givenOn: "2026-01-02",
      note: "",
      channels: [],
    });
    await erasePerson(a, blobs, "Leads", one.id, { block: true, expected: 1 });
    expect((await recordPrivacy(b, "Leads", two.id))?.consent.state).toBe("obtained");
    expect(await erasedAddresses(b, [email])).toEqual(new Set());
    expect(readyStore(b, () => new Date())?.modules.get("Leads")?.records.size).toBe(1);
  });
});
