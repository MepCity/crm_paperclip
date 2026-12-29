import { type OrgContext, withOrg } from "@crm/core";
import { cloneProfile, getAccessSnapshot, listProfiles, updateProfile } from "@crm/core/access";
import type { MailSendRequest, MailSendResult } from "@crm/core/mail/outbox";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { sql } from "@crm/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { jobQueue } from "@/server/automation/queue";
import { runAppJobs } from "@/server/automation/testing";
import { createMacro, getMacroRun, listMacroRunRecords, startMacro } from "@/server/macros/service";
import {
  changeMassMail,
  createMassMail,
  getMassMail,
  listRecipients,
  massMails,
} from "@/server/mass-mail/service";
import { stickyNotes } from "@/server/sticky-notes";
import { changeMailSending, mailSendingSettings } from "./sending";
import { mailState } from "./state";
import { getTemplateStore } from "./templates";
import { sendWorkflowMail } from "./workflow";
import { rescheduleMail } from "./write";

/** What reached the provider, and what it answers. Nothing leaves. */
const { left, provider } = vi.hoisted(() => ({
  left: [] as MailSendRequest[],
  provider: { answer: undefined as undefined | (() => Promise<MailSendResult>) },
}));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: {
      send: async (request: MailSendRequest) => {
        left.push(request);
        const { answer } = provider;
        provider.answer = undefined;
        return answer
          ? answer()
          : { status: "accepted", providerMessageId: `p-${request.idempotencyKey}` };
      },
    },
  },
}));
beforeEach(() => {
  left.length = 0;
  provider.answer = undefined;
  vi.stubEnv("MAIL_TEST_RECIPIENT", "");
  vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const CUSTOMER = "customer@example.test";
const CHANGED = "mail_sending_changed";
type Actor = { ctx: OrgContext; headers: Headers };

async function connect(ctx: OrgContext) {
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
}
async function send({ ctx, headers: own }: Actor, more: object = {}) {
  const headers = new Headers(own);
  headers.set("X-CRM-ORG", ctx.orgSlug);
  headers.set("Origin", origin);
  const response = await compose(
    new Request(`${origin}/api`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        idempotencyKey: crypto.randomUUID(),
        to: [{ address: CUSTOMER }],
        subject: "Subject",
        body: "Text",
        ...more,
      }),
    }),
    {},
  );
  return { status: response.status, body: await response.json() };
}
async function setup() {
  const { ctx, admin } = await createTestOrganization();
  await connect(ctx);
  const set = async (mode: string, testAddress?: string) =>
    changeMailSending(ctx, {
      action: "sending",
      mode,
      revision: (await mailSendingSettings(ctx)).revision,
      ...(testAddress ? { testAddress } : {}),
    });
  await set("open");
  const reopen = async () => {
    await set("closed");
    await set("open");
  };
  return {
    ctx,
    set,
    reopen,
    write: (more?: object) => send({ ctx, headers: admin.headers }, more),
  };
}
const outbox = async (ctx: OrgContext) =>
  (
    await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT status, last_error FROM mail_outbox
        WHERE organization_id = ${ctx.orgId} ORDER BY created_at`),
    )
  ).rows;
const dueNow = (ctx: OrgContext) =>
  withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE mail_outbox SET scheduled_at = NULL, next_attempt_at = NULL
      WHERE organization_id = ${ctx.orgId}`),
  );
const lead = async (ctx: OrgContext, Email = CUSTOMER) =>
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
const later = (hours = 1) => new Date(Date.now() + hours * 3_600_000).toISOString();
/** Everything that could still run, however late. */
const work = (ctx: OrgContext) => runAppJobs(ctx, { ahead: 7_200_000 });

describe("after sending was closed and opened again", () => {
  it("does not send again what was on its way when the provider answers 503", async () => {
    const { ctx, reopen, write } = await setup();
    provider.answer = async () => {
      await reopen();
      return { status: "rejected", reason: "retryable", retryable: true };
    };
    expect((await write()).status).toBe(200);
    await work(ctx);
    // The wait before the next attempt is over.
    await runAppJobs(ctx, { ahead: 4 * 7_200_000 });
    expect(left).toHaveLength(1);
    expect(await outbox(ctx)).toEqual([{ status: "failed", last_error: CHANGED }]);
  });

  it("never sends twice what the provider may have taken before a restart", async () => {
    const { ctx, reopen, write } = await setup();
    await write();
    // The process died between the hand-over and the answer.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mail_outbox SET status = 'sending', attempts = 1
        WHERE organization_id = ${ctx.orgId}`),
    );
    await reopen();
    await work(ctx);
    expect(left).toEqual([]);
    expect(await outbox(ctx)).toEqual([{ status: "failed", last_error: "delivery_unknown" }]);
  });

  it("does not store a message whose permission ended while it was written", async () => {
    const { ctx, reopen, write } = await setup();
    const { repository } = mailState;
    const original = repository.transaction.bind(repository);
    vi.spyOn(repository, "transaction").mockImplementationOnce(async (...args) => {
      await reopen();
      return original(...args);
    });
    expect(await write()).toMatchObject({ status: 409, body: { code: CHANGED } });
    await work(ctx);
    expect(left).toEqual([]);
  });

  it("lets the change wait for a message that is being stored, and then ends it", async () => {
    const { ctx, set, write } = await setup();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const storing = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const enqueue = jobQueue.enqueue.bind(jobQueue);
    vi.spyOn(jobQueue, "enqueue").mockImplementationOnce(async (...args) => {
      reached();
      await held;
      return enqueue(...args);
    });
    const written = write();
    await storing;
    let isClosed = false;
    const closing = set("closed").then(() => {
      isClosed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(isClosed).toBe(false);
    release();
    expect((await written).status).toBe(200);
    await closing;
    expect(await outbox(ctx)).toEqual([{ status: "failed", last_error: "mail_sending_closed" }]);
    await set("open");
    await work(ctx);
    expect(left).toEqual([]);
  });

  it("lets nothing slip through between many writers, two workers and an administrator", async () => {
    const { ctx, reopen, write } = await setup();
    const writers = Array.from({ length: 12 }, async (_, at) => {
      await new Promise((resolve) => setTimeout(resolve, at * 15));
      return write();
    });
    await Promise.all([...writers, reopen(), work(ctx), work(ctx)]);
    const [state] = (
      await withOrg(ctx, (tx) =>
        tx.execute(sql`SELECT count(*)::int AS waiting FROM mail_outbox o
          JOIN mail_sender_settings s USING (organization_id)
          WHERE o.organization_id = ${ctx.orgId} AND o.status = 'queued'
            AND o.requested_at < s.sending_since`),
      )
    ).rows;
    expect(state).toEqual({ waiting: 0 });
    await Promise.all([work(ctx), work(ctx)]);
    const rows = await outbox(ctx);
    expect(left).toHaveLength(rows.filter(({ status }) => status === "sent").length);
    expect(new Set(left.map(({ messageId }) => messageId)).size).toBe(left.length);
  });

  it("does not create, start or go on with a mass e-mail of before", async () => {
    const { ctx, reopen } = await setup();
    const input = { audience: { ids: [await lead(ctx)] }, templateId: await template(ctx) };
    const create = massMails.create.bind(massMails);
    vi.spyOn(massMails, "create").mockImplementationOnce(async (...args) => {
      await reopen();
      return create(...args);
    });
    await expect(createMassMail(ctx, "Leads", input)).rejects.toMatchObject({ code: CHANGED });

    const { id } = await createMassMail(ctx, "Leads", { ...input, scheduledAt: later() });
    // Closed and opened without the sweep, as by a server that stopped in between.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mail_sender_settings SET sending_since = clock_timestamp()
        WHERE organization_id = ${ctx.orgId}`),
    );
    await work(ctx);
    expect(await getMassMail(ctx, id)).toMatchObject({ status: "stopped", stopReason: CHANGED });
    expect(left).toEqual([]);
    // Its creator decides again.
    await changeMassMail(ctx, id, { action: "start" });
    await work(ctx);
    expect(left).toHaveLength(1);
  });

  it("does not send the e-mail of a macro that was started before, but does its other work", async () => {
    const { ctx, set, reopen } = await setup();
    const { id } = await createMacro(ctx, "Leads", {
      name: "Follow up",
      actions: [
        { kind: "email", templateId: await template(ctx) },
        {
          ...{ kind: "create_task", subject: "Call", dueInDays: 1, priority: null },
          ...{ status: null, ownerId: null, description: "" },
        },
      ],
    });
    const ids = [await lead(ctx)];
    const before = await startMacro(ctx, id, { ids });
    await reopen();
    await set("closed");
    const meanwhile = await startMacro(ctx, id, { ids });
    await set("open");
    await work(ctx);
    expect(left).toEqual([]);
    for (const run of [before, meanwhile]) {
      expect(await getMacroRun(ctx, run.id)).toMatchObject({ status: "done" });
      const [row] = (await listMacroRunRecords(ctx, run.id, 0)).data;
      expect(row?.results).toMatchObject([{ reason: CHANGED }, { state: "done" }]);
    }
    await startMacro(ctx, id, { ids });
    await work(ctx);
    expect(left).toHaveLength(1);
  });

  it("does not send what a workflow or a note should have sent before", async () => {
    const { ctx, set } = await setup();
    const rules = getAutomationRules();
    await rules.saveWorkflow(ctx, {
      module: "Leads",
      name: "Mail later",
      description: "",
      active: true,
      trigger: { kind: "record", on: "create", repeat: true },
      branches: [
        {
          criteria: null,
          actions: [],
          scheduled: [1, 90].map((amount) => ({
            ...{ id: crypto.randomUUID(), amount, unit: "minutes", from: "trigger" },
            direction: "after",
            actions: [
              {
                ...{ kind: "email", subject: `After ${amount}`, body: "Text" },
                recipients: [{ kind: "user", id: ctx.userId }],
              },
            ],
          })),
        },
      ],
    });
    const note = await stickyNotes.create(ctx, {
      ...{ color: "yellow", x: 0, y: 0, width: 240, height: 180 },
    });
    await lead(ctx);
    const due = Math.floor(Date.now() / 1000) - 60;
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE sticky_notes SET remind_at = to_timestamp(${due})
        WHERE organization_id = ${ctx.orgId}`),
    );
    // The first came due while it was closed; no worker ran until it was open again.
    await set("closed");
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE automation_runs SET due_at = now() - interval '1 second'
        WHERE organization_id = ${ctx.orgId} AND due_at < now() + interval '30 minutes'`),
    );
    await set("open");
    await stickyNotes.remind(ctx.orgId, note.id, String(due));
    await work(ctx);
    expect(left.map(({ message }) => message.subject)).toEqual(["After 90"]);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT subject->>'emailReason' AS reason FROM notifications
        WHERE organization_id = ${ctx.orgId} AND subject->>'noteId' = ${note.id}`),
    );
    expect(rows).toEqual([{ reason: CHANGED }]);
  });

  it("keeps a planned message to the test address when more is allowed, and no other", async () => {
    const { ctx, set, write } = await setup();
    await set("test", CUSTOMER);
    await write({ scheduledAt: later() });
    await set("open");
    await dueNow(ctx);
    await work(ctx);
    expect(left).toHaveLength(1);
  });
});

it("tells why a mass e-mail reached only the test address", async () => {
  const { ctx, set } = await setup();
  const audience = { ids: [await lead(ctx)] };
  const { id } = await createMassMail(ctx, "Leads", { audience, templateId: await template(ctx) });
  // Its message is stored and waits.
  await runAppJobs(ctx, {
    replace: [{ kind: "mail_send", version: 1, isCurrent: async () => false, run: async () => {} }],
  });
  await set("test", "test@example.test");
  expect((await listRecipients(ctx, id, 0)).data).toMatchObject([
    { state: "not_sent", reason: "recipient_not_allowed" },
  ]);
});

it("answers a repeated request for a message that failed with an error", async () => {
  const { ctx, set, reopen, write } = await setup();
  const again = { idempotencyKey: "same-draft" };
  expect((await write(again)).status).toBe(200);
  await reopen();
  expect(await write(again)).toMatchObject({ status: 409, body: { code: "mail_not_sent" } });
  expect(left).toEqual([]);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE mail_outbox SET last_error = 'delivery_unknown'
      WHERE organization_id = ${ctx.orgId}`),
  );
  expect(await write(again)).toMatchObject({
    status: 409,
    body: { code: "mail_delivery_unknown" },
  });
  await set("closed");
});

it("changes the setting and writes the audit log together or not at all", async () => {
  const { ctx, set } = await setup();
  // The log refuses an entry without an author.
  const broken = { ...ctx, userId: "" };
  await expect(
    changeMailSending(broken, { action: "sending", mode: "closed", revision: 1 }),
  ).rejects.toThrow();
  expect(await mailSendingSettings(ctx)).toMatchObject({ mode: "open", revision: 1 });
  await set("closed");
});

it("sends nothing for a person whose profile may not send e-mail", async () => {
  const { ctx, write } = await setup();
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: standard?.id ?? "",
    name: "Without mail",
  });
  const allow = (send: readonly string[]) =>
    updateProfile(ctx, {
      profileId: profile.id,
      permissions: {
        ...profile.permissions,
        email: { ...profile.permissions.email, send: [...send] },
      } as typeof profile.permissions,
    });
  await allow([]);
  const member = await addAccessTestMember(ctx, { profile: profile.id });
  await connect(member.ctx);
  const person = { ctx: member.ctx, headers: member.headers };
  const id = await lead(member.ctx);
  const refused = { status: 403, body: { code: "permission_denied" } };
  expect((await getAccessSnapshot(member.ctx)).permissions.email.send).toEqual([]);
  expect(await send(person)).toMatchObject(refused);
  expect(await send(person, { record: { module: "Leads", id } })).toMatchObject(refused);
  expect(await outbox(ctx)).toEqual([]);
  expect((await write()).status).toBe(200);

  await allow(["Leads"]);
  expect((await send(person, { record: { module: "Leads", id } })).status).toBe(200);
  const planned = await send(person, { record: { module: "Leads", id }, scheduledAt: later() });
  expect(planned.status).toBe(200);
  await allow([]);
  await expect(
    rescheduleMail(member.ctx, planned.body.data.id, { scheduledAt: later(3) }),
  ).rejects.toMatchObject({ code: "permission_denied" });

  // A note is mail too, and a macro writes in the name of whoever starts it.
  const note = await stickyNotes.create(member.ctx, {
    ...{ color: "yellow", x: 0, y: 0, width: 240, height: 180 },
  });
  const due = new Date(Date.now() + 60_000);
  await stickyNotes.change(member.ctx, note.id, { remindAt: due.toISOString() });
  await stickyNotes.remind(ctx.orgId, note.id, String(Math.floor(due.getTime() / 1000)));
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT subject->>'emailReason' AS reason FROM notifications
      WHERE organization_id = ${ctx.orgId} AND subject->>'noteId' = ${note.id}`),
  );
  expect(rows).toEqual([{ reason: "not_allowed" }]);
  const macro = await createMacro(ctx, "Leads", {
    name: "Mail",
    visibility: "public",
    actions: [{ kind: "email", templateId: await template(ctx) }],
  });
  const run = await startMacro(member.ctx, macro.id, { ids: [id] });
  await runAppJobs(ctx);
  const [row] = (await listMacroRunRecords(member.ctx, run.id, 0)).data;
  expect(row?.results).toMatchObject([{ reason: "no_send" }]);
  expect(
    await sendWorkflowMail(member.ctx, {
      ...{ idempotencyKey: crypto.randomUUID(), module: "Leads", recordId: null },
      requestedAt: new Date().toISOString(),
      ...{ recipients: [ctx.userId], subject: "Subject", body: "Text" },
    }),
  ).toBe("refused");
});
