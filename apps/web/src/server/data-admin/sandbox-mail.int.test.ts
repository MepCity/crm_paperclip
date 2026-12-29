import { access, rm } from "node:fs/promises";
import path from "node:path";
import { type OrgContext, requireOrgContext, withOrg } from "@crm/core";
import { DEFAULT_PAGE } from "@crm/core/inventory-templates/model";
import { mergeToken, unsubscribeToken } from "@crm/core/mail/merge";
import { optedOutAddresses } from "@crm/core/mail/opt-out";
import { createUnsubscribeToken } from "@crm/core/mail/unsubscribe";
import { UnsubscribeLinkStore } from "@crm/core/mail/unsubscribe-links";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createSandbox, deployChanges, sandboxChanges } from "@crm/core/sandbox";
import { createTestOrganization, runDueJobs, setTestMailSending } from "@crm/core/testing";
import { closeDb, createDb, type Database, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/unsubscribe/[token]/route";
import { getRecordService } from "@/lib/records";
import { jobCatalog, jobQueue } from "@/server/automation/queue";
import { jobHandlers } from "@/server/automation/runtime";
import { documentMerges, mergeFile } from "@/server/document-merges/service";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { optOut } from "@/server/mail/opt-out";
import { mailState } from "@/server/mail/state";
import { getTemplateStore } from "@/server/mail/templates";
import { changeMassMail, createMassMail } from "@/server/mass-mail/service";

const folder = vi.hoisted(() => {
  const name = `${process.env.TMPDIR ?? "/tmp"}/crm-sandbox-mail-${process.pid}-${Date.now()}`;
  process.env.MEP_ATTACHMENTS_DIR = `${name}/attachments`;
  process.env.MEP_EXPORTS_DIR = `${name}/exports`;
  return name;
});
const { left } = vi.hoisted(() => ({ left: [] as unknown[] }));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: {
      send: async (request: unknown) => {
        left.push(request);
        return { status: "accepted", providerMessageId: "p" };
      },
    },
  },
}));

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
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
  await rm(folder, { recursive: true, force: true });
});

const EMAIL = "ayse@example.test";
async function setup(prepare?: (ctx: OrgContext) => Promise<void>) {
  const { ctx, admin } = await createTestOrganization();
  await setTestMailSending(ctx);
  await prepare?.(ctx);
  const sandbox = await createSandbox(ctx, {
    name: "Trial",
    description: "",
    address: "trial",
    kind: "configuration",
    pages: null,
    modules: [],
    recordLimit: 100,
    userIds: [ctx.userId],
  });
  return { ctx, sandbox, inside: await requireOrgContext(admin.headers, sandbox.slug) };
}
const deployAll = async (ctx: OrgContext, id: string) => {
  const { changes } = await sandboxChanges(ctx, id);
  await deployChanges(ctx, id, {
    changes: changes.map(({ id: one, state }) => ({ id: one, state })),
    overwrite: false,
    note: "",
  });
  return changes;
};
const lead = (ctx: OrgContext) =>
  getRecordService(ctx).create("Leads", { Last_Name: "Ada", Company: "Example", Email: EMAIL });
const template = (ctx: OrgContext, bodyHtml: string) =>
  getTemplateStore(ctx).create({
    ...{ module: "Leads", name: "News", subject: "News", bodyHtml },
    status: "active" as const,
    folderId: null,
  });
/** Somebody's own templates are not deployed. */
const publish = (ctx: OrgContext, table: string, id: string) =>
  withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE ${sql.identifier(table)} SET visibility = 'public'
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
  );
const count = async (ctx: OrgContext, table: string) =>
  Number(
    (
      await withOrg(ctx, (tx) =>
        tx.execute(
          sql`SELECT count(*) AS n FROM ${sql.identifier(table)} WHERE organization_id = ${ctx.orgId}`,
        ),
      )
    ).rows[0]?.n,
  );
const run = (ctx: OrgContext) =>
  runDueJobs({
    ...{ queue: jobQueue, catalog: jobCatalog, handlers: jobHandlers() },
    organizationId: ctx.orgId,
  });

const visit = async (method: "GET" | "POST", orgId: string, linkId: string | null = null) => {
  const token = createUnsubscribeToken({ orgId, linkId, address: EMAIL });
  const request = new Request(`http://localhost:3000/unsubscribe/${token}`, { method });
  return (method === "GET" ? GET : POST)(request, { params: Promise.resolve({ token }) });
};

it("opens no unsubscribe page, and its links take nobody out of the mailings", async () => {
  const { ctx, inside } = await setup();
  await lead(ctx);
  await lead(inside);
  expect((await visit("GET", inside.orgId)).status).toBe(404);
  expect((await visit("POST", inside.orgId)).status).toBe(404);
  for (const one of [ctx, inside]) {
    expect(await count(one, "mail_opt_outs")).toBe(0);
    expect(await optedOutAddresses(one, [EMAIL])).toEqual([]);
  }
  expect((await visit("GET", ctx.orgId)).status).toBe(200);
});

it("keeps to what people asked for in production, at any time", async () => {
  const { ctx, inside } = await setup();
  await lead(ctx);
  await optOut(ctx, EMAIL, null);
  expect(await count(inside, "mail_opt_outs")).toBe(0);
  expect(await optedOutAddresses(inside, [EMAIL])).toEqual([EMAIL]);
  // The other way round a trial says nothing about production.
  await optOut(inside, "other@example.test", null);
  expect(await optedOutAddresses(ctx, ["other@example.test"])).toEqual([]);
});

it("neither sends nor plans a mass e-mail", async () => {
  const { inside } = await setup();
  await mailState.repository.createMailbox({
    ...{ organizationId: inside.orgId, id: `box-${inside.orgId}`, ownerUserId: inside.userId },
    ...{ provider: "google", status: "connected", credentialRef: null },
    ...{ lastSyncAt: null, lastError: null },
  });
  const { id: recordId } = await lead(inside);
  const { id: templateId } = await template(inside, "<p>News</p>");
  const refused = { messageKey: "sandboxOnly" };
  const later = new Date(Date.now() + 86_400_000).toISOString();
  for (const scheduledAt of [null, later])
    await expect(
      createMassMail(inside, "Leads", { audience: { ids: [recordId] }, templateId, scheduledAt }),
    ).rejects.toMatchObject(refused);
  expect(await count(inside, "mass_mails")).toBe(0);
  // One that is there all the same stays where it is.
  const { rows } = await withOrg(inside, (tx) =>
    tx.execute(sql`INSERT INTO mass_mails (organization_id, module, template_id, template_name,
        mailbox_id, status, scheduled_at, created_by)
      VALUES (${inside.orgId}, 'Leads', ${templateId}, 'News', ${`box-${inside.orgId}`}, 'stopped',
        now(), ${inside.userId}) RETURNING id`),
  );
  const id = String(rows[0]?.id);
  await expect(changeMassMail(inside, id, { action: "start" })).rejects.toMatchObject(refused);
  await expect(changeMassMail(inside, id, { scheduledAt: later })).rejects.toMatchObject(refused);
  await run(inside);
  expect(left).toEqual([]);
});

it("deploys an unsubscribe link with the template that names it", async () => {
  const { ctx, sandbox, inside } = await setup();
  const link = await new UnsubscribeLinkStore(inside).create({ name: "News", pageText: "Bye" });
  const { id } = await template(inside, `<a href="${unsubscribeToken(link.id)}">Leave</a>`);
  await publish(inside, "email_templates", id);
  const { changes } = await sandboxChanges(ctx, sandbox.id);
  expect(changes.find(({ kind }) => kind === "email_template")?.needs).toEqual([
    `unsubscribe_link/${link.id}`,
  ]);
  await deployAll(ctx, sandbox.id);
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);
  expect(await (await visit("GET", ctx.orgId, link.id)).text()).toContain("Bye");
});

it("keeps the files of a mail merge to itself and deploys only the letter", async () => {
  const { ctx, sandbox, inside } = await setup();
  const { id: recordId } = await lead(inside);
  const { id: templateId } = await getInventoryTemplateStore(inside).create({
    ...{ use: "merge", module: "Leads", name: "Letter" },
    definition: {
      ...{ kind: "html", page: DEFAULT_PAGE, numbers: false },
      html: `<p>${mergeToken("Leads", "Last_Name")}</p>`,
    },
  });
  await publish(inside, "inventory_templates", templateId);
  const merge = await documentMerges.start(inside, {
    ...{ module: "Leads", templateId, recordIds: [recordId], attach: true },
  });
  expect(merge.status).toBe("ready");
  expect((await mergeFile(inside, merge.id)).status).toBe(200);
  await expect(mergeFile(ctx, merge.id)).rejects.toMatchObject({ code: "not_found" });
  const place = (one: OrgContext) => access(path.join(folder, "exports", one.orgId));
  await place(inside);
  await expect(place(ctx)).rejects.toThrow();
  expect((await deployAll(ctx, sandbox.id)).map(({ kind }) => kind)).toEqual([
    "inventory_template",
  ]);
  expect(await count(ctx, "document_merges")).toBe(0);
  await expect(place(ctx)).rejects.toThrow();
  const there = await getInventoryTemplateStore(ctx).forMerging("Leads", templateId);
  expect(there.name).toBe("Letter");
});

it("leaves the sender policy and address in production and rejects a foreign binding", async () => {
  const addressId = crypto.randomUUID();
  const { ctx, inside } = await setup(async (production) => {
    await withOrg(production, async (tx) => {
      await tx.execute(sql`INSERT INTO organization_email_addresses
        (organization_id, id, display_name, address_normalized, idempotency_key, created_by)
        VALUES (${production.orgId}, ${addressId}, 'Support', 'support@example.test', 'sender', ${production.userId})`);
      await tx.execute(sql`INSERT INTO mail_sender_settings (organization_id, default_address_id, can_choose)
        VALUES (${production.orgId}, ${addressId}, false)
        ON CONFLICT (organization_id) DO UPDATE
          SET default_address_id = excluded.default_address_id, can_choose = false`);
    });
  });
  expect(await count(ctx, "mail_sender_settings")).toBe(1);
  expect(await count(inside, "mail_sender_settings")).toBe(0);
  expect(await count(inside, "organization_email_addresses")).toBe(0);
  await expect(
    withOrg(inside, (tx) =>
      tx.execute(sql`
    INSERT INTO mail_sender_settings (organization_id, default_address_id)
    VALUES (${inside.orgId}, ${addressId})`),
    ),
  ).rejects.toThrow();
});
