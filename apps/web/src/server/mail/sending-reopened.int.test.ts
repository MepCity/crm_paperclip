import { type OrgContext, withOrg } from "@crm/core";
import { cloneProfile, getAccessSnapshot, listProfiles, updateProfile } from "@crm/core/access";
import { inMailFont } from "@crm/core/mail/mail-font";
import type { MailSendRequest, MailSendResult } from "@crm/core/mail/outbox";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { sql } from "@crm/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as mailboxes } from "@/app/crm/v2.2/mail/mailboxes/route";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getMadeModules } from "@/lib/made-modules";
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
import { getDraftStore } from "./drafts";
import { changeMailSending, mailSendingNow, mailSendingSettings } from "./sending";
import { mailState } from "./state";
import { organizationSender, storeRecords } from "./stored-records-testing";
import { getTemplateStore } from "./templates";
import { sendWorkflowMail } from "./workflow";
import { rescheduleMail } from "./write";

/** What reached the provider, and what it answers. Nothing leaves. */
const { left, provider } = vi.hoisted(() => ({
  left: [] as MailSendRequest[],
  provider: {
    answer: undefined as undefined | (() => Promise<MailSendResult>),
    /** Something that happens between the worker's check and the last one. */
    before: undefined as undefined | (() => Promise<unknown>),
  },
}));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: {
      send: async (request: MailSendRequest) => {
        const { before } = provider;
        provider.before = undefined;
        if (before) {
          await before();
          // As the real sender asks directly before each request.
          const { recipientGuard } = await import("@/server/mail/sending");
          const { to, cc, bcc } = request.message;
          await recipientGuard([...to, ...cc, ...bcc], request.organizationId, {
            at: null,
            ...request.asked,
          });
        }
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
  provider.before = undefined;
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
    credentialRef: `credential-${ctx.userId}`,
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
        permission: (await mailSendingNow(ctx.orgId)).since,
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

/** A person who may send from these modules, and the right as it changes. */
async function memberOf(ctx: OrgContext, modules: readonly string[]) {
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: standard?.id ?? "",
    name: `Mail ${crypto.randomUUID()}`,
  });
  const allow = (send: readonly string[]) =>
    updateProfile(ctx, {
      profileId: profile.id,
      permissions: {
        ...profile.permissions,
        email: { ...profile.permissions.email, send: [...send] },
      } as typeof profile.permissions,
    });
  await allow(modules);
  const member = await addAccessTestMember(ctx, { profile: profile.id });
  await connect(member.ctx);
  const person = { ctx: member.ctx, headers: member.headers };
  return { ctx: member.ctx, allow, write: (more?: object) => send(person, more) };
}
/** A rule that writes to its administrator about every new lead. */
const mailRule = (ctx: OrgContext, minutes: readonly number[] = []) => {
  const actions = [
    {
      ...{ kind: "email" as const, subject: "Rule", body: "Text" },
      recipients: [{ kind: "user" as const, id: ctx.userId }],
    },
  ];
  return getAutomationRules().saveWorkflow(ctx, {
    ...{ module: "Leads", name: "Mail", description: "", active: true },
    trigger: { kind: "record", on: "create", repeat: true },
    branches: [
      {
        criteria: null,
        actions: minutes.length ? [] : actions,
        scheduled: minutes.map((amount) => ({
          ...{ id: crypto.randomUUID(), amount, unit: "minutes", from: "trigger" },
          ...{ direction: "after", actions },
        })),
      },
    ],
  });
};
const runs = async (ctx: OrgContext) =>
  (
    await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT id, status, actions->0->>'reason' AS reason FROM automation_runs
        WHERE organization_id = ${ctx.orgId} ORDER BY created_at`),
    )
  ).rows;
type Inside = {
  now(): Date;
  runAll(...args: unknown[]): Promise<void>;
  afterWrite(...args: unknown[]): Promise<void>;
};
/** The parts of the engine a test stops or gives another clock. */
const engine = () => getAutomation() as unknown as Inside;

describe("when a request counts", () => {
  let release = async () => {};
  beforeAll(async () => {
    release = await storeRecords();
  });
  afterAll(() => release());

  it("does not mail about a record that was stored while it was closed", async () => {
    const { ctx, set } = await setup();
    await mailRule(ctx);
    await set("closed");
    // The server stops before the rules hear of the record; they do when it is open again.
    const heard = vi.spyOn(engine(), "afterWrite").mockRejectedValueOnce(new Error("stopped"));
    await lead(ctx);
    expect(heard).toHaveBeenCalledTimes(1);
    await set("open");
    await vi.waitFor(
      async () => expect(await runs(ctx)).toMatchObject([{ status: "not_sent", reason: CHANGED }]),
      { timeout: 20_000, interval: 250 },
    );
    await work(ctx);
    expect(left).toEqual([]);
  }, 40_000);

  it.each([-5, 5])("does not depend on a server whose clock is %i minutes off", async (minutes) => {
    const { ctx, reopen } = await setup();
    await mailRule(ctx);
    const clock = vi
      .spyOn(engine(), "now")
      .mockImplementation(() => new Date(Date.now() + minutes * 60_000));
    // Stored, but the server stopped before it did anything.
    vi.spyOn(engine(), "runAll").mockResolvedValueOnce();
    await lead(ctx);
    await getAutomation().idle();
    await reopen();
    clock.mockRestore();
    const [first] = await runs(ctx);
    await getAutomation().runScheduled(ctx.orgId, String(first?.id));
    await work(ctx);
    expect(left).toEqual([]);
    expect(await runs(ctx)).toMatchObject([{ status: "not_sent", reason: CHANGED }]);

    vi.spyOn(engine(), "now").mockImplementation(() => new Date(Date.now() + minutes * 60_000));
    await lead(ctx, "second@example.test");
    await getAutomation().idle();
    await work(ctx);
    expect(left).toHaveLength(1);
  });

  it("refuses a click made before the present permission, however late it arrives", async () => {
    const { ctx, set, write } = await setup();
    await set("closed");
    const permission = async () => (await mailSendingNow(ctx.orgId)).since;
    const closed = await permission();
    await set("open");
    expect(await write({ permission: closed })).toMatchObject({
      status: 409,
      body: { code: CHANGED },
    });
    expect((await write({ permission: await permission() })).status).toBe(200);
    await work(ctx);
    expect(left).toHaveLength(1);
  });

  it("refuses a click made before anybody ever chose a setting", async () => {
    const { ctx, admin } = await createTestOrganization();
    await connect(ctx);
    const headers = new Headers(admin.headers);
    headers.set("X-CRM-ORG", ctx.orgSlug);
    const seen = async () =>
      (await mailboxes(new Request(`${origin}/api`, { headers }), {})).json();
    const before = await seen();
    expect(before).toMatchObject({ sending: "closed", permission: expect.any(String) });
    await changeMailSending(ctx, { action: "sending", mode: "open", revision: 0 });
    const write = (more: object) => send({ ctx, headers: admin.headers }, more);
    expect(await write({ permission: before.permission })).toMatchObject({
      status: 409,
      body: { code: CHANGED },
    });
    expect((await write({ permission: (await seen()).permission })).status).toBe(200);
  });

  it.each([undefined, null, "", "yesterday", 7, "0000-01-01T00:00:00Z"])(
    "does not take a request for one of now that names its permission as %j",
    async (permission) => {
      const { ctx, write } = await setup();
      expect(await write({ permission })).toMatchObject({ status: 409, body: { code: CHANGED } });
      expect(await outbox(ctx)).toEqual([]);
    },
  );

  it("sends what was asked for in the very millisecond of the permission, and not before", async () => {
    const { ctx } = await setup();
    // A time the application works out in milliseconds is never cut to one before the permission.
    expect((await mailSendingNow(ctx.orgId)).since).toMatch(/:\d\d(\.\d{1,3})?[+-]/);
    await mailRule(ctx);
    const { id: macro } = await createMacro(ctx, "Leads", {
      name: "Mail",
      actions: [{ kind: "email", templateId: await template(ctx) }],
    });
    const note = await stickyNotes.create(ctx, {
      ...{ color: "yellow", x: 0, y: 0, width: 240, height: 180 },
    });
    vi.spyOn(engine(), "runAll").mockResolvedValue();
    for (const [micros, expected] of [
      [300, 0],
      [900, 3],
    ] as const) {
      left.length = 0;
      const id = await lead(ctx);
      await getAutomation().idle();
      await startMacro(ctx, macro, { ids: [id] });
      const { rows } = await withOrg(ctx, async (tx) => {
        const at = (us: number) =>
          sql`date_trunc('milliseconds', now()) + ${us}::int * interval '1 microsecond'`;
        const own = sql`organization_id = ${ctx.orgId}`;
        await tx.execute(
          sql`UPDATE mail_sender_settings SET sending_since = ${at(400)} WHERE ${own}`,
        );
        await tx.execute(sql`UPDATE macro_runs SET created_at = ${at(micros)} WHERE ${own}`);
        await tx.execute(
          sql`UPDATE sticky_notes SET remind_at = ${at(micros)}, reminded_at = NULL WHERE ${own}`,
        );
        return tx.execute(sql`UPDATE automation_runs SET asked_at = ${at(micros)}
          WHERE ${own} AND status = 'pending' RETURNING id,
            (SELECT floor(extract(epoch FROM remind_at))::bigint FROM sticky_notes WHERE ${own}) AS due`);
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
      await getAutomation().runScheduled(ctx.orgId, String(rows[0]?.id));
      await stickyNotes.remind(ctx.orgId, note.id, String(rows[0]?.due));
      await work(ctx);
      expect(left, `${micros} µs`).toHaveLength(expected);
    }
  });

  it("goes on with what every setting since allowed", async () => {
    const { ctx, set, write } = await setup();
    await write({ scheduledAt: later() });
    // The provider asks for a new grant while the setting narrows to the very address.
    provider.before = () => set("test", CUSTOMER);
    await dueNow(ctx);
    await work(ctx);
    expect(left).toHaveLength(1);
    await write();
    await set("open");
    await set("test", CUSTOMER);
    await work(ctx);
    expect(left).toHaveLength(2);
    // Closed in between, it is another permission also for this address.
    await write();
    await set("closed");
    await set("test", CUSTOMER);
    await work(ctx);
    expect(left).toHaveLength(2);
  });

  it("ends the jobs of what waits together with it", async () => {
    const { ctx, set, write } = await setup();
    for (let at = 0; at < 5; at++) await write({ scheduledAt: later() });
    const waiting = async () =>
      Number(
        (
          await withOrg(ctx, (tx) =>
            tx.execute(sql`SELECT count(*) AS count FROM jobs WHERE organization_id = ${ctx.orgId}
              AND kind = 'mail_send' AND status = 'queued'`),
          )
        ).rows[0]?.count,
      );
    expect(await waiting()).toBe(5);
    await set("closed");
    expect(await waiting()).toBe(0);
  });
});

describe("the right of the writer", () => {
  it("is asked for again when a planned message leaves", async () => {
    const { ctx } = await setup();
    const writer = await memberOf(ctx, ["Leads"]);
    const record = { module: "Leads", id: await lead(writer.ctx) };
    const planned = { record, scheduledAt: later() };
    expect((await writer.write(planned)).status).toBe(200);
    // Another module is not the one it was written in.
    await writer.allow(["Contacts"]);
    await dueNow(ctx);
    await work(ctx);
    expect(left).toEqual([]);
    expect(await outbox(ctx)).toEqual([{ status: "failed", last_error: "mail_not_permitted" }]);
    await writer.allow(["Leads"]);
    expect((await writer.write({ record })).status).toBe(200);
    await work(ctx);
    expect(left).toHaveLength(1);
  });

  it("is the one of the module of the record, also of a module somebody made", async () => {
    const { ctx } = await setup();
    const profileIds = (await listProfiles(ctx)).map(({ id }) => id);
    const { apiName } = await getMadeModules(ctx).create({
      ...{ singular: "Site", plural: "Sites", profileIds },
    });
    const writer = await memberOf(ctx, [apiName]);
    const { id } = await getRecordService(ctx).create(
      apiName as "Leads",
      {
        Name: "Bridge",
        Owner: writer.ctx.userId,
      } as never,
    );
    const about = { record: { module: apiName, id }, scheduledAt: later() };
    const planned = await writer.write(about);
    expect(planned.status).toBe(200);
    const again = () => rescheduleMail(writer.ctx, planned.body.data.id, { scheduledAt: later(3) });
    await again();
    await writer.allow(["Leads"]);
    await expect(again()).rejects.toMatchObject({ code: "mail_not_permitted" });
    await dueNow(ctx);
    await runAppJobs(ctx, { ahead: 4 * 7_200_000 });
    expect(left).toEqual([]);
    expect(await outbox(ctx)).toEqual([{ status: "failed", last_error: "mail_not_permitted" }]);
  });
});

it("stores one message to each recipient for all of them or for none", async () => {
  const { ctx, reopen, write } = await setup();
  const to = (...names: string[]) => ({
    ...{ idempotencyKey: "same-draft", separately: true },
    to: names.map((name) => ({ address: `${name}@example.test` })),
  });
  expect((await write(to("a", "b"))).status).toBe(200);
  await reopen();
  expect(await write(to("a", "c"))).toMatchObject({ status: 409 });
  await work(ctx);
  expect(left).toEqual([]);
  expect(await outbox(ctx)).toHaveLength(2);
});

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
    // With its job, which names the due time: a job of another time does nothing.
    await withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`UPDATE automation_runs
        SET due_at = date_trunc('milliseconds', now() - interval '1 second')
        WHERE organization_id = ${ctx.orgId} AND due_at < now() + interval '30 minutes'
        RETURNING id, extract(epoch FROM due_at) * 1000 AS due`);
      const [run] = rows;
      const moved = await tx.execute(sql`UPDATE jobs SET run_at = now(),
          payload = payload || jsonb_build_object('dueRef', ${String(Math.round(Number(run?.due)))}::text)
        WHERE organization_id = ${ctx.orgId} AND payload->>'runId' = ${String(run?.id)} RETURNING id`);
      expect([rows.length, moved.rows.length]).toEqual([1, 1]);
    });
    await set("open");
    await stickyNotes.remind(ctx.orgId, note.id, String(due));
    await work(ctx);
    expect(left.map(({ message }) => message.subject)).toEqual(["After 90"]);
    const runs = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT status, actions->0->>'reason' AS reason FROM automation_runs
        WHERE organization_id = ${ctx.orgId} ORDER BY due_at`),
    );
    expect(runs.rows).toEqual([
      { status: "not_sent", reason: CHANGED },
      { status: "done", reason: null },
    ]);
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
  ).rejects.toMatchObject({ code: "mail_not_permitted" });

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
  ).toBe("mail_not_permitted");
});

describe("a draft in one state leaves once", () => {
  const SECOND = "second@example.test";
  /** A window of the draft: it knows nothing of the others and names each request anew. */
  async function draftOf(more: object = {}) {
    const all = await setup();
    const { ctx, write } = all;
    const second = { mailboxId: await organizationSender(ctx, SECOND) };
    const id = crypto.randomUUID();
    const first = { mailboxId: `box-${ctx.userId}` };
    const window = (change: object = {}, senderChosen = false) =>
      write({
        ...{ bodyHtml: "<p>Text</p>", ...first, ...more },
        ...{ draft: { id, senderChosen }, ...change },
      });
    const sent = async () => {
      await work(ctx);
      return left.map(({ message }) => message.from[0]?.address);
    };
    return { ...all, id, first, second, window, sent };
  }

  it("from two windows, one after the other and at the same moment", async () => {
    const { window, sent } = await draftOf();
    const answers = await Promise.all([window(), window(), window()]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(new Set(answers.map(({ body }) => body.data.id)).size).toBe(1);
    expect(await sent()).toHaveLength(1);
    // Also after it has left.
    expect((await window()).body.data.status).toBe("sent");
    expect(await sent()).toHaveLength(1);
  });

  it("whatever a window fills in by itself", async () => {
    const { ctx, window, sent } = await draftOf();
    const [master, merged] = [await lead(ctx), await lead(ctx)];
    await window({ record: { module: "Leads", id: merged } });
    const font = { family: "Verdana", size: 10 } as const;
    await window({
      ...{ bodyHtml: inMailFont("<p>Text</p>", font), summary: "Text", body: "Text " },
      record: { module: "Leads", id: master },
    });
    await window({ to: [{ address: CUSTOMER.toUpperCase() }] });
    expect(await sent()).toHaveLength(1);
  });

  it.each([
    ["recipient", { to: [{ address: "another@example.test" }] }],
    ["copy", { cc: [{ address: "copy@example.test" }] }],
    ["hidden copy", { bcc: [{ address: "copy@example.test" }] }],
    ["subject", { subject: "Another" }],
    ["text", { bodyHtml: "<p>Another</p>" }],
    ["time", { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() }],
    ["way", { separately: true, cc: [{ address: "copy@example.test" }] }],
  ])("and once more after its %s was changed, from however many windows", async (_, change) => {
    const { ctx, window } = await draftOf();
    await window();
    const answers = await Promise.all([window(change), window(change)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(await outbox(ctx)).toHaveLength("separately" in change ? 3 : 2);
    // Back to the first words: that message has been taken.
    await window();
    expect(await outbox(ctx)).toHaveLength("separately" in change ? 3 : 2);
  });

  it("whichever sender a window shows, until the person chooses another", async () => {
    const { window, first, second, sent } = await draftOf();
    await window();
    // The default is another one since.
    await window(second);
    expect(await sent()).toEqual(["sender@example.test"]);
    await Promise.all([window(second, true), window(second, true)]);
    expect(await sent()).toEqual(["sender@example.test", SECOND]);
    await window(first, true);
    await window();
    expect(await sent()).toHaveLength(2);
  });

  it("and again, once, when it certainly did not leave", async () => {
    const { ctx, reopen, window, sent } = await draftOf();
    await window();
    await reopen();
    await work(ctx);
    expect(await outbox(ctx)).toMatchObject([{ status: "failed" }]);
    const answers = await Promise.all([window(), window()]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(await sent()).toHaveLength(1);
    expect(await outbox(ctx)).toHaveLength(2);
  });

  it("and not again when it may have left", async () => {
    const { ctx, window, sent } = await draftOf();
    provider.answer = () => Promise.reject(new Error("The connection broke."));
    await window();
    await work(ctx);
    expect(await window()).toMatchObject({
      status: 409,
      body: { code: "mail_delivery_unknown" },
    });
    expect(await sent()).toHaveLength(1);
  });

  it("also with files, after the first window has discarded it", async () => {
    const { ctx, id, window, sent } = await draftOf();
    const drafts = getDraftStore(ctx);
    await drafts.save(id, { to: CUSTOMER });
    const file = await drafts.addAttachment(id, {
      ...{ body: new Blob(["x"]).stream(), fileName: "a.txt", mediaType: "text/plain" },
    });
    const attachments = [{ ...file, contentType: "text/plain", blobRef: `draft:${id}:${file.id}` }];
    expect((await window({ attachments })).status).toBe(200);
    await drafts.discard(id);
    expect((await window({ attachments })).status).toBe(200);
    expect(await sent()).toHaveLength(1);
  });

  it("for each writer: the draft of another person is not theirs", async () => {
    const { ctx, id, window, sent } = await draftOf();
    await window();
    const other = await memberOf(ctx, ["Leads"]);
    const own = { bodyHtml: "<p>Text</p>", draft: { id, senderChosen: false } };
    expect((await other.write(own)).status).toBe(200);
    expect(await sent()).toHaveLength(2);
  });

  it("keeps the sender the person saw with the draft", async () => {
    const { ctx } = await setup();
    const drafts = getDraftStore(ctx);
    const id = crypto.randomUUID();
    const sender = { id: "box", chosen: true };
    await drafts.save(id, { to: CUSTOMER, sender });
    expect(await drafts.get(id)).toMatchObject({ sender });
    await drafts.save(id, { to: CUSTOMER });
    expect(await drafts.get(id)).not.toHaveProperty("sender");
  });
});
