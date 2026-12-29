import { type OrgContext, withOrg } from "@crm/core";
import type { MailSendRequest } from "@crm/core/mail/outbox";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, sql } from "@crm/db";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  PATCH as change,
  GET as settings,
} from "@/app/api/definitions/[orgSlug]/organization-addresses/route";
import { GET as mailboxes } from "@/app/crm/v2.2/mail/mailboxes/route";
import { PUT as reschedule } from "@/app/crm/v2.2/mail/messages/[id]/schedule/route";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { getRecordService } from "@/lib/records";
import { runAppJobs } from "@/server/automation/testing";
import {
  changeMassMail,
  createMassMail,
  getMassMail,
  listMassMails,
  massMails,
  previewAudience,
} from "@/server/mass-mail/service";
import { stickyNotes } from "@/server/sticky-notes";
import { mailSendingNow } from "./sending";
import { listMailConversations } from "./service";
import { mailState } from "./state";
import { getTemplateStore } from "./templates";
import { sendWorkflowMail } from "./workflow";

/** What would have left the application. Nothing does. */
const { left } = vi.hoisted(() => ({ left: [] as MailSendRequest[] }));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: {
      send: async (request: MailSendRequest) => {
        left.push(request);
        return { status: "accepted", providerMessageId: `p-${request.idempotencyKey}` };
      },
    },
  },
}));
beforeEach(() => {
  left.length = 0;
  const runtime = new URL(process.env.DATABASE_URL ?? "");
  runtime.username = "crm_app";
  runtime.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", runtime.toString());
  vi.stubEnv("MAIL_TEST_RECIPIENT", "");
  vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Actor = { headers: Headers };
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const TEST = "test@example.test";
const CUSTOMER = "customer@example.test";

function request(actor: Actor, slug: string, method: string, body?: object) {
  const headers = new Headers(actor.headers);
  headers.set("X-CRM-ORG", slug);
  headers.set("Origin", origin);
  return new Request(`${origin}/api`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const answer = async (response: Response) => ({
  status: response.status,
  body: await response.json(),
});

async function setup() {
  const { ctx, admin } = await createTestOrganization();
  await mailState.repository.createMailbox({
    organizationId: ctx.orgId,
    id: `box-${ctx.userId}`,
    ownerUserId: ctx.userId,
    provider: "google",
    status: "connected",
    address: "sender@example.test",
    credentialRef: null,
    lastSyncAt: null,
    lastError: null,
  });
  const read = async () =>
    (await answer(await settings(request(admin, ctx.orgSlug, "GET"), {}))).body.sending;
  const patch = async (body: object, actor: Actor = admin) =>
    answer(await change(request(actor, ctx.orgSlug, "PATCH", { action: "sending", ...body }), {}));
  const set = async (mode: string, testAddress?: string) => {
    const { revision } = await read();
    const saved = await patch({ mode, revision, ...(testAddress ? { testAddress } : {}) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    return saved.body.sending;
  };
  const write = async (to = CUSTOMER, more: object = {}) =>
    answer(
      await compose(
        request(admin, ctx.orgSlug, "POST", {
          idempotencyKey: crypto.randomUUID(),
          to: [{ address: to }],
          subject: "Subject",
          body: "Text",
          permission: (await mailSendingNow(ctx.orgId)).since,
          ...more,
        }),
        {},
      ),
    );
  const opened = async () =>
    (await answer(await mailboxes(request(admin, ctx.orgSlug, "GET"), {}))).body.sending;
  return { ctx, admin, read, patch, set, write, opened };
}
const outbox = async (ctx: OrgContext) =>
  (
    await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT status, last_error FROM mail_outbox
        WHERE organization_id = ${ctx.orgId} ORDER BY created_at`),
    )
  ).rows;
const lead = async (ctx: OrgContext, Email: string) =>
  (await getRecordService(ctx).create("Leads", { Last_Name: "Example", Company: "Example", Email }))
    .id;
const template = async (ctx: OrgContext) =>
  (
    await getTemplateStore(ctx).create({
      ...{ module: "Leads", name: "News", subject: "News", bodyHtml: "<p>News</p>" },
      status: "active",
      folderId: null,
    })
  ).id;

it("starts closed, and only administrators of the email settings change it, in the audit log", async () => {
  const { ctx, read, patch, set, write, opened } = await setup();
  const closed = { mode: "closed", testAddress: null, revision: 0, serverLimited: false };
  expect(await read()).toEqual(closed);
  expect(await opened()).toBe("closed");
  expect(await write()).toMatchObject({ status: 409, body: { code: "mail_sending_closed" } });
  // An organization that chose its default sender before there was this setting is closed too.
  await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO mail_sender_settings (organization_id, can_choose)
      VALUES (${ctx.orgId}, true)`),
  );
  expect(await read()).toEqual(closed);

  const member = await addAccessTestMember(ctx);
  expect((await patch({ mode: "open", revision: 0 }, member)).status).toBe(403);
  expect((await patch({ mode: "test", revision: 0 })).status).toBe(400);
  expect((await patch({ mode: "test", testAddress: "nobody", revision: 0 })).status).toBe(400);
  expect((await patch({ mode: "everybody", revision: 0 })).status).toBe(400);
  expect(await read()).toEqual(closed);

  expect(await set("test", TEST)).toMatchObject({ mode: "test", testAddress: TEST, revision: 1 });
  // Somebody who still sees the old state changes nothing.
  const late = await patch({ mode: "open", revision: 0 });
  expect(late).toMatchObject({ status: 400, body: { code: "DUPLICATE_DATA" } });
  expect(late.body.message).toContain("Somebody else changed this setting");
  expect(await read()).toMatchObject({ mode: "test", revision: 1 });
  // The address is kept for the next trial, and the same choice again is no change.
  expect(await set("open")).toMatchObject({ mode: "open", testAddress: TEST, revision: 2 });
  expect(await set("open")).toMatchObject({ revision: 2 });
  expect(await opened()).toBeUndefined();
  await set("closed");
  const audit = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT action, target_name FROM audit_log
      WHERE organization_id = ${ctx.orgId} AND area = 'mail_sending' ORDER BY occurred_at`),
  );
  expect(audit.rows).toEqual([
    { action: "updated", target_name: TEST },
    { action: "activated", target_name: null },
    { action: "deactivated", target_name: null },
  ]);
});

it("asks each organization for its own setting", async () => {
  const [one, other] = [await setup(), await setup()];
  await one.set("open");
  expect(await other.read()).toMatchObject({ mode: "closed", revision: 0 });
  expect(await other.write()).toMatchObject({ body: { code: "mail_sending_closed" } });
  // The database keeps the rows apart too, whatever a query asks for.
  const runtime = createDb(process.env.CRM_DATABASE_URL ?? "");
  try {
    const { rows } = await runtime.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.org_id', ${other.ctx.orgId}, true)`);
      return tx.execute(sql`SELECT organization_id FROM mail_sender_settings`);
    });
    expect(rows).toEqual([]);
  } finally {
    await closeDb(runtime);
  }
});

it("writes to the test address only, then to everybody, unless the server limits it", async () => {
  const { ctx, read, set, write, opened } = await setup();
  await set("test", TEST);
  expect(await opened()).toBe("test");
  const refused = { status: 409, body: { code: "recipient_not_allowed" } };
  expect(await write(CUSTOMER)).toMatchObject(refused);
  expect(await write(TEST, { cc: [{ address: CUSTOMER }] })).toMatchObject(refused);
  expect((await write(TEST)).status).toBe(200);
  await set("open");
  expect((await write(CUSTOMER)).status).toBe(200);
  await runAppJobs(ctx);
  expect(left.map(({ message }) => message.to[0]?.address).sort()).toEqual([CUSTOMER, TEST]);

  vi.stubEnv("MAIL_TEST_RECIPIENT", TEST);
  expect(await read()).toMatchObject({ mode: "open", serverLimited: true });
  expect(await opened()).toBe("test");
  expect(await write(CUSTOMER)).toMatchObject(refused);
  expect((await write(TEST)).status).toBe(200);
  await set("closed");
  expect(await write(TEST)).toMatchObject({ body: { code: "mail_sending_closed" } });
});

it("ends what waits when it is closed, and sends none of it after it is opened again", async () => {
  const { ctx, admin, set, write } = await setup();
  await set("open");
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const planned = await write(CUSTOMER, { scheduledAt: later });
  const now = await write(CUSTOMER);
  expect([planned.status, now.status]).toEqual([200, 200]);
  const audience = { ids: [await lead(ctx, CUSTOMER)] };
  const mass = await createMassMail(ctx, "Leads", {
    audience,
    templateId: await template(ctx),
    scheduledAt: later,
  });

  await set("closed");
  const failed = { status: "failed", last_error: "mail_sending_closed" };
  expect(await outbox(ctx)).toEqual([failed, failed]);
  expect((await listMailConversations(ctx, "scheduled")).data.map(({ state }) => state)).toEqual([
    "mail_sending_closed",
    "mail_sending_closed",
  ]);
  expect(await getMassMail(ctx, mass.id)).toMatchObject({
    status: "stopped",
    stopReason: "mail_sending_closed",
  });
  await expect(changeMassMail(ctx, mass.id, { action: "start" })).rejects.toMatchObject({
    code: "mail_sending_closed",
  });
  await set("open");
  await runAppJobs(ctx, { ahead: 7_200_000 });
  expect(left).toEqual([]);
  expect(await outbox(ctx)).toEqual([failed, failed]);

  // Only the creator starts it again.
  await changeMassMail(ctx, mass.id, { action: "start" });
  await runAppJobs(ctx, { ahead: 7_200_000 });
  expect(left).toHaveLength(1);

  // A planned time cannot be changed to go around the setting.
  const waiting = await write(CUSTOMER, { scheduledAt: later });
  await set("test", TEST);
  expect((await outbox(ctx)).at(-1)).toEqual({
    status: "failed",
    last_error: "recipient_not_allowed",
  });
  const moved = await answer(
    await reschedule(
      request(admin, ctx.orgSlug, "PUT", {
        scheduledAt: new Date(Date.now() + 7_200_000).toISOString(),
      }),
      { params: Promise.resolve({ id: waiting.body.data.id }) },
    ),
  );
  expect(moved).toMatchObject({ status: 409, body: { code: "recipient_not_allowed" } });
});

it("keeps what waits for the test address, and sends nothing left over from a closed time", async () => {
  const { ctx, set, write } = await setup();
  await set("open");
  await write(TEST);
  await write(TEST, { bcc: [{ address: CUSTOMER }] });
  await set("test", TEST);
  expect(await outbox(ctx)).toEqual([
    { status: "queued", last_error: null },
    { status: "failed", last_error: "recipient_not_allowed" },
  ]);
  // As if a message had been written while the setting was being closed, or before the update.
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE mail_sender_settings SET sending = 'closed'
      WHERE organization_id = ${ctx.orgId}`),
  );
  await set("open");
  expect((await outbox(ctx))[0]).toMatchObject({
    status: "failed",
    last_error: "mail_sending_changed",
  });
  await runAppJobs(ctx);
  expect(left).toEqual([]);
});

it("says why to mass email, workflows and reminders", async () => {
  const { ctx, set } = await setup();
  const audience = { ids: [await lead(ctx, CUSTOMER), await lead(ctx, TEST)] };
  const templateId = await template(ctx);
  const workflow = () =>
    sendWorkflowMail(ctx, {
      idempotencyKey: crypto.randomUUID(),
      requestedAt: new Date().toISOString(),
      module: "Leads",
      recordId: null,
      recipients: [ctx.userId],
      subject: "Subject",
      body: "Text",
    });
  async function remind() {
    const note = await stickyNotes.create(ctx, {
      ...{ color: "yellow", x: 0, y: 0, width: 240, height: 180 },
    });
    const due = new Date(Date.now() + 60_000);
    await stickyNotes.change(ctx, note.id, { remindAt: due.toISOString() });
    await stickyNotes.remind(ctx.orgId, note.id, String(Math.floor(due.getTime() / 1000)));
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT subject FROM notifications
        WHERE organization_id = ${ctx.orgId} AND subject->>'noteId' = ${note.id}`),
    );
    return rows[0]?.subject;
  }
  expect(await previewAudience(ctx, "Leads", audience)).toMatchObject({
    sending: "closed",
    ready: 0,
    skipped: { mail_sending_closed: 2 },
  });
  expect(await listMassMails(ctx, "Leads")).toMatchObject({ sending: "closed" });
  await expect(createMassMail(ctx, "Leads", { audience, templateId })).rejects.toMatchObject({
    code: "mail_sending_closed",
  });
  expect(await workflow()).toBe("mail_sending_closed");
  expect(await remind()).toMatchObject({ emailNotSent: true, emailReason: "mail_sending_closed" });

  await set("test", TEST);
  expect(await previewAudience(ctx, "Leads", audience)).toMatchObject({
    sending: "test",
    ready: 1,
    skipped: { test_only: 1 },
  });
  expect(await workflow()).toBe("recipient_not_allowed");
  expect(await remind()).toMatchObject({ emailReason: "recipient_not_allowed" });
  const { id } = await createMassMail(ctx, "Leads", { audience, templateId });
  await runAppJobs(ctx);
  expect(await getMassMail(ctx, id)).toMatchObject({ counts: { sent: 1, skipped: 1 } });

  await set("open");
  expect(await workflow()).toBe("queued");
  expect(await previewAudience(ctx, "Leads", audience)).toMatchObject({ ready: 2 });
});

it("stops a mass email under way when the setting is closed between its batches", async () => {
  const { ctx, set } = await setup();
  await set("open");
  const ids: string[] = [];
  for (let at = 0; at < 30; at++) ids.push(await lead(ctx, `customer${at}@example.test`));
  const { id } = await createMassMail(ctx, "Leads", {
    audience: { ids },
    templateId: await template(ctx),
  });
  const waiting = massMails.waiting.bind(massMails);
  let batches = 0;
  vi.spyOn(massMails, "waiting").mockImplementation(async (...args) => {
    // Closed without the sweep, as when the two happen at the same time.
    if (++batches === 2)
      await withOrg(ctx, (tx) =>
        tx.execute(sql`UPDATE mail_sender_settings SET sending = 'closed'
          WHERE organization_id = ${ctx.orgId}`),
      );
    return waiting(...args);
  });
  await runAppJobs(ctx, {
    replace: [{ kind: "mail_send", version: 1, isCurrent: async () => false, run: async () => {} }],
  });
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT count(*)::int AS stored FROM mail_outbox
      WHERE organization_id = ${ctx.orgId}`),
  );
  expect([batches, rows[0]?.stored]).toEqual([2, 25]);
  expect(await getMassMail(ctx, id)).toMatchObject({
    status: "stopped",
    stopReason: "mail_sending_closed",
    counts: { waiting: 5 },
  });
  expect(left).toEqual([]);
});
