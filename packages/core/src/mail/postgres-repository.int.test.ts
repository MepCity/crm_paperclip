import { randomUUID } from "node:crypto";
import { createDb, type Database } from "@crm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BlobKey, BlobStore } from "../attachments/blob-store";
import { sweepAbandonedBlobs } from "../attachments/content-blobs";
import { readStorage } from "../data-admin/storage";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { HandlerRegistry, jobFailure, PostgresJobQueue, Worker } from "../jobs";
import { createAesGcmSecretBox } from "../secrets/secret-box";
import { countWaitingMail, removeMember } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import { MailDraftStore } from "./drafts";
import {
  createMailJobCatalog,
  createMailOutbox,
  createMailSendHandler,
  type MailSender,
  type OutboxOptions,
} from "./outbox";
import { createPostgresCredentialStore } from "./postgres-credentials";
import { createPostgresMailRepository } from "./postgres-repository";
import { describeMailRepositoryContract } from "./repository-contract-suite";
import { mailTouches } from "./touches";
import type { MailMessage } from "./types";

let app: Database;
let admin: pg.Client;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  // The restricted runtime role, so that row level security applies to every query here.
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  app = createDb(url.toString());
});
afterAll(async () => {
  await app?.$client.end();
  await admin?.end();
});

describeMailRepositoryContract("postgres", async () => {
  const { ctx } = await createTestOrganization();
  const peer = await addTestMember(ctx, "member");
  return {
    repository: createPostgresMailRepository(),
    orgId: ctx.orgId,
    owner: ctx.userId,
    peer: peer.ctx.userId,
  };
});

const TABLES = [
  "mail_mailboxes",
  "mail_credentials",
  "mail_sync_states",
  "mail_threads",
  "mail_bodies",
  "mail_body_images",
  "mail_messages",
  "mail_attachments",
  "mail_links",
  "mail_outbox",
];
const counts = async (orgId: string) => {
  const found: Record<string, number> = {};
  for (const table of [...TABLES, "jobs"]) {
    const { rows } = await admin.query(
      `select count(*)::int as n from ${table} where organization_id = $1`,
      [orgId],
    );
    found[table] = rows[0].n;
  }
  return found;
};

const files = new Map<string, Uint8Array>();
const keyOf = ({ orgId, attachmentId }: BlobKey) => `${orgId}/${attachmentId}`;
const blobs = {
  async stage(key: BlobKey, body: ReadableStream<Uint8Array>) {
    const bytes = new Uint8Array(await new Response(body).arrayBuffer());
    files.set(keyOf(key), bytes);
    return { size: bytes.length, sha256: "0".repeat(64), mediaType: "text/plain" };
  },
  async publish() {},
  async read(key: BlobKey) {
    return new Response(Buffer.from(files.get(keyOf(key)) as Uint8Array)).body;
  },
  async delete(key: BlobKey) {
    files.delete(keyOf(key));
  },
} as unknown as BlobStore;

const sealed = createAesGcmSecretBox({
  keys: new Map([["k1", Buffer.alloc(32, 1)]]),
  activeKeyId: "k1",
});
const aad = { orgId: "o", context: "mail" } as never;

async function mailbox() {
  const { ctx } = await createTestOrganization();
  const repository = createPostgresMailRepository();
  const box = await repository.createMailbox({
    organizationId: ctx.orgId,
    id: `box-${randomUUID()}`,
    ownerUserId: ctx.userId,
    provider: "google",
    status: "connected",
    credentialRef: "credential",
    lastSyncAt: null,
    lastError: null,
  });
  return { ctx, box, repository };
}

let clock = 0;
/** What one process of the application has. */
function start(send: MailSender["send"], change = {}) {
  const queue = new PostgresJobQueue(createMailJobCatalog(), () => Date.now() + clock);
  const options: OutboxOptions = {
    repository: { ...createPostgresMailRepository(), ...change },
    queue,
    sender: { send },
    now: () => new Date(Date.now() + clock),
    canReadRecord: () => true,
    recordAddressLookup: { findByAddress: async () => [] },
  };
  const handler = createMailSendHandler(options);
  const worker = (drainMs = 30_000) =>
    new Worker({
      queue,
      catalog: createMailJobCatalog(),
      handlers: new HandlerRegistry([handler]),
      workerId: randomUUID(),
      pollMs: 10,
      drainMs,
    });
  return {
    options,
    handler,
    worker,
    compose: (ctx: OrgContext, mailboxId: string, more = {}) =>
      createMailOutbox(ctx, options).compose(
        {
          idempotencyKey: randomUUID(),
          mailboxId,
          from: { address: "me@example.test" },
          to: [{ address: "you@example.test" }],
          subject: "Subject",
          bodyRef: "ref",
          ...more,
        },
        { body: "Text" },
      ),
  };
}
const accepted = () =>
  vi.fn<MailSender["send"]>(async () => ({ status: "accepted", providerMessageId: randomUUID() }));

it("counts messages with records once, whatever mailboxes they lie in", async () => {
  const { ctx, box, repository } = await mailbox();
  const other = await mailbox();
  const add = async (owner: typeof other, id: string, more: Partial<MailMessage> = {}) => {
    await owner.repository.upsertMessage({
      ...{ organizationId: owner.ctx.orgId, id, mailboxId: owner.box.id, threadId: null },
      ...{ providerMessageKey: id, messageIdHeader: `<${id}@example.test>`, inReplyTo: null },
      ...{ references: [], subject: "Subject", from: [{ address: "a@example.test" }] },
      ...{ to: [{ address: "b@example.test" }], cc: [], bcc: [] },
      ...{ sentAt: "2026-06-10T00:00:00.000Z", receivedAt: "2026-06-10T00:00:00.000Z" },
      ...{ folder: "inbox", summary: "", bodyRef: id },
      ...more,
    });
  };
  const link = (
    owner: typeof other,
    messageId: string,
    module: "contacts" | "accounts",
    ambiguous = false,
  ) =>
    owner.repository.putLink({
      ...{ organizationId: owner.ctx.orgId, messageId, module, recordId: "7" },
      ...{ source: "auto", ambiguous },
    });
  const mine = { ctx, box, repository };
  const same = { messageIdHeader: "<same@example.test>" };
  await add(mine, "received", same);
  await add(mine, "sent", { ...same, folder: "sent" });
  await add(mine, "old", {
    ...{ sentAt: "2026-01-01T00:00:00.000Z", receivedAt: "2026-01-01T00:00:00.000Z" },
  });
  await add(mine, "draft", { folder: "draft" });
  await add(mine, "unclear");
  await add(other, "elsewhere");
  await link(mine, "received", "contacts");
  await link(mine, "sent", "accounts");
  for (const id of ["old", "draft"]) await link(mine, id, "contacts");
  await link(mine, "unclear", "contacts", true);
  await link(other, "elsewhere", "contacts");
  expect(await mailTouches(ctx.orgId, new Date("2026-06-01T00:00:00Z"))).toEqual([
    {
      sent: true,
      refs: [
        { module: "Accounts", id: "7" },
        { module: "Contacts", id: "7" },
      ],
    },
  ]);
});

describe("sending from PostgreSQL", () => {
  it("sends once with two processes at work, and moves the record to the sent copy", async () => {
    const { ctx, box, repository } = await mailbox();
    const send = accepted();
    const [a, b] = [start(send), start(send)];
    const items = await Promise.all(Array.from({ length: 8 }, () => a.compose(ctx, box.id)));
    const first = items[0]?.id ?? "";
    const lead = { module: "leads" as const, recordId: "1" };
    await repository.putLink({
      ...lead,
      organizationId: ctx.orgId,
      messageId: `${first}-draft`,
      source: "manual",
      ambiguous: false,
    });
    const workers = [a.worker(), b.worker()];
    for (const worker of workers) worker.start();
    await vi.waitFor(async () => {
      const { rows } = await admin.query(
        "select count(*)::int as n from mail_outbox where organization_id = $1 and status = 'sent'",
        [ctx.orgId],
      );
      expect(rows).toEqual([{ n: 8 }]);
    }, 10_000);
    await Promise.all(workers.map((worker) => worker.stop()));
    expect(send).toHaveBeenCalledTimes(8);
    expect(new Set(send.mock.calls.map(([message]) => message.idempotencyKey)).size).toBe(8);
    expect(await repository.links(ctx.orgId, [`${first}-draft`, `${first}-sent`])).toMatchObject([
      { ...lead, messageId: `${first}-sent` },
    ]);
    expect((await repository.contents(ctx.orgId, [`${first}-sent`])).get(`${first}-sent`)).toEqual({
      body: "Text",
      unread: false,
      starred: false,
    });
  });

  it("does not send again when a process died while the provider was asked", async () => {
    const { ctx, box, repository } = await mailbox();
    const hanging = vi.fn<MailSender["send"]>(() => new Promise(() => {}));
    const dead = start(hanging);
    const item = await dead.compose(ctx, box.id);
    const cut = dead.worker(0);
    cut.start();
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled(), 5000);
    // Gone without a word: it takes no other job and leaves this one as it is.
    expect(await cut.stop()).toEqual({ forced: true });
    // Its lease runs out while the other process runs.
    clock += 10 * 60_000;
    const send = accepted();
    const other = start(send).worker();
    other.start();
    await vi.waitFor(async () => {
      expect(await repository.findOutboxItem(ctx.orgId, item.id)).toMatchObject({
        status: "failed",
        lastError: "delivery_unknown",
      });
    }, 5000);
    await other.stop();
    expect(send).not.toHaveBeenCalled();
    expect(await repository.findMessage(ctx.orgId, `${item.id}-sent`)).toBeUndefined();
  });

  it("sends after all when a process died before the provider was asked", async () => {
    const { ctx, box, repository } = await mailbox();
    const never = accepted();
    const taken = vi.fn(() => new Promise<never>(() => {}));
    const dead = start(never, { moveOutboxItem: taken });
    const item = await dead.compose(ctx, box.id);
    const cut = dead.worker(0);
    cut.start();
    await vi.waitFor(() => expect(taken).toHaveBeenCalled(), 5000);
    // Gone without a word: it takes no other job and leaves this one as it is.
    expect(await cut.stop()).toEqual({ forced: true });
    clock += 10 * 60_000;
    const send = accepted();
    const other = start(send).worker();
    other.start();
    await vi.waitFor(async () => {
      expect((await repository.findOutboxItem(ctx.orgId, item.id))?.status).toBe("sent");
    }, 10_000);
    await other.stop();
    expect(never).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends at the new time when a message is given another one, and only once", async () => {
    const { ctx, box, repository } = await mailbox();
    const send = accepted();
    const process = start(send);
    const soon = () => new Date(Date.now() + clock + 700).toISOString();
    const later = await process.compose(ctx, box.id, { scheduledAt: soon() });
    const sooner = await process.compose(ctx, box.id, { scheduledAt: "2099-01-01T00:00:00Z" });
    const outbox = createMailOutbox(ctx, process.options);
    await outbox.reschedule(later.messageId, "2099-01-01T00:00:00.000Z");
    // Twice the same time is two jobs, and one message.
    const at = soon();
    await outbox.reschedule(sooner.messageId, at);
    await outbox.reschedule(sooner.messageId, at);
    const workers = [process.worker(), start(send).worker()];
    for (const worker of workers) worker.start();
    await vi.waitFor(async () => {
      expect((await repository.findOutboxItem(ctx.orgId, sooner.id))?.status).toBe("sent");
      const { rows } = await admin.query(
        `select count(*)::int as n from jobs where organization_id = $1 and status in ('queued', 'running')
          and run_at < now() + interval '1 day'`,
        [ctx.orgId],
      );
      expect(rows).toEqual([{ n: 0 }]);
    }, 10_000);
    await Promise.all(workers.map((worker) => worker.stop()));
    expect(send.mock.calls.map(([message]) => message.idempotencyKey)).toEqual([sooner.id]);
    expect(await repository.findOutboxItem(ctx.orgId, later.id)).toMatchObject({
      status: "queued",
      scheduledAt: "2099-01-01T00:00:00.000Z",
    });
    await expect(
      outbox.reschedule(sooner.messageId, "2099-01-01T00:00:00Z"),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(outbox.reschedule(later.messageId, "2020-01-01T00:00:00Z")).rejects.toBeInstanceOf(
      ValidationError,
    );
    const { ctx: other } = await addTestMember(ctx, "admin");
    await expect(
      createMailOutbox(other, process.options).reschedule(later.messageId, "2099-01-01T00:00:00Z"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps a message waiting while the database fails before the provider is asked", async () => {
    const { ctx, box, repository } = await mailbox();
    const send = accepted();
    const away = Object.assign(new Error("away"), { code: "57P01" });
    const { compose, handler, options } = start(send);
    let failing = true;
    options.sender = {
      send,
      async prepare(request) {
        if (failing) throw away;
        return { status: "ready", send: () => send(request) };
      },
    };
    const item = await compose(ctx, box.id);
    const run = () =>
      handler.run({
        organizationId: ctx.orgId,
        job: { id: "job", payload: { outboxId: item.id }, attempts: 5, maxAttempts: 5 },
        signal: new AbortController().signal,
        checkpoint: async () => {},
      } as never);
    const error = await run().catch((caught: unknown) => caught);
    expect(jobFailure(error)).toMatchObject({ code: "database_unavailable" });
    expect(await repository.findOutboxItem(ctx.orgId, item.id)).toMatchObject({
      status: "queued",
      attempts: 0,
    });
    // A sender that is certain, although it was asked to send already, leaves no doubt either.
    failing = false;
    send.mockResolvedValueOnce({
      status: "rejected",
      reason: "retryable",
      retryable: true,
      cause: away,
    });
    expect(jobFailure(await run().catch((caught: unknown) => caught))).toMatchObject({
      code: "database_unavailable",
    });
    expect((await repository.findOutboxItem(ctx.orgId, item.id))?.status).toBe("queued");
    await run();
    expect((await repository.findOutboxItem(ctx.orgId, item.id))?.status).toBe("sent");
  });

  it("stores a message and its job together or not at all, once for its key", async () => {
    const { ctx, box } = await mailbox();
    const { compose } = start(accepted());
    const key = randomUUID();
    const twice = await Promise.all([
      compose(ctx, box.id, { idempotencyKey: key }),
      compose(ctx, box.id, { idempotencyKey: key }),
    ]);
    expect(twice[0]).toEqual(twice[1]);
    const before = await counts(ctx.orgId);
    expect(before).toMatchObject({ mail_outbox: 1, mail_messages: 1, mail_bodies: 1, jobs: 1 });
    const failing = start(accepted(), {
      putBody: async () => {
        throw new Error("no space");
      },
    });
    await expect(failing.compose(ctx, box.id)).rejects.toThrow("no space");
    expect(await counts(ctx.orgId)).toEqual(before);
  });
});

describe("files of a message", () => {
  it("stay when its draft goes, and go with it", async () => {
    const { ctx, box, repository } = await mailbox();
    const drafts = new MailDraftStore(ctx, { blobs, assertRecord: async () => {} });
    const draftId = randomUUID();
    await drafts.save(draftId, { subject: "S", bodyHtml: "<p>x</p>" });
    const file = await drafts.addAttachment(draftId, {
      body: new Response("abc").body as never,
      fileName: "a.txt",
      mediaType: "text/plain",
    });
    const { rows } = await admin.query(
      "select blob_id from mail_draft_attachments where organization_id = $1",
      [ctx.orgId],
    );
    const blob = `${ctx.orgId}/${rows[0].blob_id}`;
    const { compose } = start(accepted());
    const attachment = {
      id: file.id,
      name: "a.txt",
      size: 3,
      contentType: "text/plain",
      blobRef: `draft:${draftId}:${file.id}`,
    };
    // Somebody else's draft, or a file that is gone, is refused and leaves nothing.
    await expect(
      compose(ctx, box.id, {
        attachments: [{ ...attachment, blobRef: `draft:${draftId}:${randomUUID()}` }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await counts(ctx.orgId)).mail_messages).toBe(0);
    const item = await compose(ctx, box.id, { idempotencyKey: draftId, attachments: [attachment] });
    await drafts.discard(draftId);
    await sweepAbandonedBlobs(ctx, blobs, -1);
    expect(files.has(blob)).toBe(true);
    // The sent copy gets the same file although the draft is gone.
    const worker = start(accepted()).worker();
    worker.start();
    await vi.waitFor(async () => {
      expect((await repository.findOutboxItem(ctx.orgId, item.id))?.status).toBe("sent");
    }, 5000);
    await worker.stop();
    const held = await admin.query(
      "select distinct blob_id from mail_attachments where organization_id = $1",
      [ctx.orgId],
    );
    expect(held.rows).toEqual([{ blob_id: rows[0].blob_id }]);
    // One file for both copies in the report, and three bytes of it.
    const { mail } = await readStorage(ctx);
    expect(mail).toMatchObject({ count: 2, users: [{ userId: ctx.userId }] });
    const text = await admin.query(
      `select sum(octet_length(subject) + octet_length(summary)
        + octet_length(concat(from_list, to_list, cc_list, bcc_list)))::int as n
       from mail_messages where organization_id = $1`,
      [ctx.orgId],
    );
    expect(mail.bytes).toBe(text.rows[0].n + "Text".length + "abc".length);
    await admin.query("delete from mail_messages where organization_id = $1", [ctx.orgId]);
    await sweepAbandonedBlobs(ctx, blobs, -1);
    expect(files.has(blob)).toBe(false);
  });

  it("reach everybody when one draft becomes a message to each recipient", async () => {
    const { ctx, box, repository } = await mailbox();
    const drafts = new MailDraftStore(ctx, { blobs, assertRecord: async () => {} });
    const draftId = randomUUID();
    await drafts.save(draftId, { subject: "S" });
    const file = await drafts.addAttachment(draftId, {
      body: new Response("abc").body as never,
      fileName: "a.txt",
      mediaType: "text/plain",
    });
    const attachments = [
      {
        ...{ id: file.id, name: "a.txt", size: 3, contentType: "text/plain" },
        blobRef: `draft:${draftId}:${file.id}`,
      },
    ];
    const { compose } = start(accepted());
    const items: { id: string }[] = [];
    for (const key of ["one", "two"])
      items.push(await compose(ctx, box.id, { idempotencyKey: `${draftId}-${key}`, attachments }));
    await drafts.discard(draftId);
    const worker = start(accepted()).worker();
    worker.start();
    await vi.waitFor(async () => {
      for (const { id } of items)
        expect((await repository.findOutboxItem(ctx.orgId, id))?.status).toBe("sent");
    }, 8000);
    await worker.stop();
    const { rows } = await admin.query(
      "select count(*)::int as files, count(blob_id)::int as stored from mail_attachments where organization_id = $1",
      [ctx.orgId],
    );
    expect(rows).toEqual([{ files: 4, stored: 4 }]);
  }, 15_000);
});

describe("taking a message back", () => {
  it("makes it a draft again, with its text, file, image and record, and sends nothing", async () => {
    const { ctx, box, repository } = await mailbox();
    const drafts = new MailDraftStore(ctx, { blobs, assertRecord: async () => {} });
    const draftId = randomUUID();
    await drafts.save(draftId, { subject: "S" });
    const file = await drafts.addAttachment(draftId, {
      body: new Response("abc").body as never,
      fileName: "a.txt",
      mediaType: "text/plain",
    });
    const { options } = start(accepted());
    const outbox = createMailOutbox(ctx, options);
    const item = await outbox.compose(
      {
        idempotencyKey: draftId,
        mailboxId: box.id,
        from: { address: "me@example.test" },
        to: [{ address: "you@example.test", name: 'A "B", C' }, { address: "x@example.test" }],
        bcc: [{ address: "hidden@example.test" }],
        subject: "Subject",
        bodyRef: "ref",
        scheduledAt: "2099-01-01T00:00:00Z",
        attachments: [
          {
            id: file.id,
            name: "a.txt",
            size: 3,
            contentType: "text/plain",
            blobRef: `draft:${draftId}:${file.id}`,
          },
        ],
      },
      { body: "One <two>\nthree" },
      { module: "quotes", recordId: "quote-1" },
    );
    await drafts.discard(draftId);
    const back = () => outbox.withdraw(item.messageId, (message) => drafts.restore(message));
    // Two clicks make one draft.
    const answers = await Promise.allSettled([back(), back()]);
    expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const [draft, ...more] = await drafts.list({ module: "Quotes", id: "quote-1" });
    expect(more).toEqual([]);
    expect(await drafts.get(draft?.id ?? "")).toMatchObject({
      to: '"A \\"B\\", C" <you@example.test>; x@example.test',
      bcc: "hidden@example.test",
      subject: "Subject",
      bodyHtml: "<div>One &lt;two&gt;<br>three</div>",
      record: { module: "Quotes", id: "quote-1" },
      attachments: [{ name: "a.txt", size: 3 }],
    });
    expect(await repository.findOutboxItem(ctx.orgId, item.id)).toMatchObject({
      status: "cancelled",
    });
    expect((await repository.waiting(ctx.orgId, { ownerUserId: ctx.userId, limit: 5 })).total).toBe(
      0,
    );
    expect(await repository.links(ctx.orgId, [item.messageId])).toEqual([]);
  });
});

describe("who can reach a mailbox", () => {
  const fill = async () => {
    const { ctx } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const repository = createPostgresMailRepository();
    await repository.createMailbox({
      organizationId: ctx.orgId,
      id: "box",
      ownerUserId: member.ctx.userId,
      provider: "google",
      status: "connected",
      credentialRef: "credential",
      lastSyncAt: null,
      lastError: null,
    });
    const { compose } = start(accepted());
    await compose(member.ctx, "box", { scheduledAt: "2099-01-01T00:00:00Z" });
    await createPostgresCredentialStore(ctx.orgId).put("credential", sealed.seal("token", aad));
    return { ctx, member, repository };
  };

  it("holds credentials only sealed, and only for a mailbox", async () => {
    const { ctx } = await fill();
    const store = createPostgresCredentialStore(ctx.orgId);
    expect(sealed.open((await store.get("credential")) ?? "", aad)).toBe("token");
    await expect(store.put("credential", "plain-token")).rejects.toThrow();
    await expect(store.put("unknown", sealed.seal("x", aad))).rejects.toThrow();
    expect(await createPostgresCredentialStore(randomUUID()).get("credential")).toBeNull();
    await store.delete("credential");
    expect(await store.get("credential")).toBeNull();
  });

  it("closes every table to a session of another organization, by row level security", async () => {
    const { ctx } = await fill();
    const { ctx: other } = await createTestOrganization();
    const client = await app.$client.connect();
    try {
      for (const table of TABLES)
        for (const org of ["", other.orgId]) {
          await client.query("begin");
          await client.query("select set_config('app.org_id', $1, true)", [org]);
          const { rows } = await client.query(
            `select count(*)::int as n from ${table} where organization_id = $1`,
            [ctx.orgId],
          );
          expect(rows, table).toEqual([{ n: 0 }]);
          await client.query("rollback");
        }
    } finally {
      client.release();
    }
  });

  const empty = Object.fromEntries(TABLES.map((table) => [table, 0]));

  it("deletes everything private when its owner leaves, and says what will not be sent", async () => {
    const { ctx, member } = await fill();
    expect(await counts(ctx.orgId)).toMatchObject({ mail_messages: 1, mail_credentials: 1 });
    expect(await countWaitingMail(ctx)).toEqual({ [member.ctx.userId]: 1 });
    await expect(countWaitingMail(member.ctx)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await removeMember(ctx, { userId: member.ctx.userId })).toEqual({
      cancelled: 1,
      files: [],
    });
    expect(await counts(ctx.orgId)).toMatchObject(empty);
  });

  it("keeps what is on records when its owner leaves, for those who saw it before", async () => {
    const { ctx, member, repository } = await fill();
    const lead = { module: "leads" as const, recordId: "lead-1" };
    const add = async (id: string, linked: boolean, shared: boolean, folder = "inbox") => {
      await repository.putThread({
        organizationId: ctx.orgId,
        id: `thread-${id}`,
        mailboxId: "box",
        source: "headers",
        providerThreadKey: null,
      });
      await repository.upsertMessage({
        organizationId: ctx.orgId,
        id,
        mailboxId: "box",
        threadId: `thread-${id}`,
        providerMessageKey: id,
        messageIdHeader: null,
        inReplyTo: null,
        references: [],
        subject: id,
        from: [{ address: "customer@example.test" }],
        to: [],
        cc: [],
        bcc: [],
        sentAt: "2026-01-01T00:00:00Z",
        receivedAt: null,
        folder: folder as "inbox",
        summary: "",
        bodyRef: `body-${id}`,
      });
      await repository.putBody(ctx.orgId, "box", `body-${id}`, { body: id });
      if (linked)
        await repository.putLink({
          ...lead,
          organizationId: ctx.orgId,
          messageId: id,
          source: "manual",
          ambiguous: false,
        });
      if (shared) await repository.setShared(ctx.orgId, id, true);
    };
    await add("private", false, false);
    await add("linked", true, false);
    await add("shared", true, true);
    await add("unlinked", false, true);
    // One that waits and is on the record too.
    const { options } = start(accepted());
    const waiting = await createMailOutbox(member.ctx, options).compose(
      {
        idempotencyKey: randomUUID(),
        mailboxId: "box",
        from: { address: "me@example.test" },
        to: [{ address: "you@example.test" }],
        subject: "Waiting",
        bodyRef: "waiting",
        scheduledAt: "2099-01-01T00:00:00Z",
      },
      { body: "Waiting" },
      lead,
    );
    await repository.setShared(ctx.orgId, waiting.messageId, true);
    const seen = async (viewerId: string, more = {}) =>
      (
        await repository.conversations(ctx.orgId, {
          viewerId,
          scope: { ...lead, ...more },
          readable: [],
          limit: 50,
        })
      ).conversations.flatMap(({ messages }) => messages.map(({ id }) => id));
    const before = await seen(ctx.userId);
    expect(before).toEqual(["shared"]);
    expect(await removeMember(ctx, { userId: member.ctx.userId })).toMatchObject({ cancelled: 2 });

    expect(await seen(ctx.userId)).toEqual(before);
    expect((await repository.contents(ctx.orgId, ["shared"])).get("shared")?.body).toBe("shared");
    expect(await seen(ctx.userId, { waiting: true })).toEqual([waiting.messageId]);
    expect(await repository.waitingOf(ctx.orgId, [waiting.messageId])).toMatchObject([
      { item: { status: "cancelled", lastError: "member_removed" } },
    ]);
    expect((await repository.owners(ctx.orgId, ["box"])).get("box")).toEqual({
      userId: member.ctx.userId,
      name: member.user.name,
      former: true,
    });
    expect(await repository.findMailbox(ctx.orgId, "box")).toMatchObject({
      status: "disconnected",
      credentialRef: null,
    });
    // "private" and the first waiting message are gone, with their text and threads.
    expect(await counts(ctx.orgId)).toMatchObject({
      mail_messages: 4,
      mail_bodies: 4,
      mail_threads: 3,
      mail_credentials: 0,
      mail_outbox: 1,
    });
    // Neither is ever sent.
    await admin.query("update mail_outbox set scheduled_at = now() where organization_id = $1", [
      ctx.orgId,
    ]);
    await admin.query("update jobs set run_at = now() where organization_id = $1", [ctx.orgId]);
    const send = accepted();
    const worker = start(send).worker();
    worker.start();
    await vi.waitFor(async () => {
      const { rows } = await admin.query(
        "select distinct status from jobs where organization_id = $1",
        [ctx.orgId],
      );
      expect(rows).toEqual([{ status: "cancelled" }]);
    }, 5000);
    await worker.stop();
    expect(send).not.toHaveBeenCalled();
    // Back in the organization, the person sees their own again.
    await admin.query(
      "insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')",
      [ctx.orgId, member.ctx.userId],
    );
    expect((await seen(member.ctx.userId)).sort()).toEqual(["linked", "shared"]);
    expect((await repository.owners(ctx.orgId, ["box"])).get("box")?.former).toBe(false);
    await admin.query("delete from organizations where id = $1", [ctx.orgId]);
    expect(await counts(ctx.orgId)).toEqual({ ...empty, jobs: 0 });
  });

  it("stores a record whose long text mentions an address", async () => {
    const { ctx } = await createTestOrganization();
    // Random, since a repetitive text would be compressed below the limit of an index entry.
    const text = `ask info@example.test ${Array.from({ length: 300 }, randomUUID).join(" ")}`;
    await admin.query(
      "insert into record_store_heads (organization_id, revision, writer) values ($1, 1, $2)",
      [ctx.orgId, randomUUID()],
    );
    await admin.query(
      `insert into record_store_entries
        (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
       values ($1, 'record', 'Contacts', '1', $2, 1, 0)`,
      [ctx.orgId, { id: "1", fields: { Email: " A@example.test ", Description: text } }],
    );
    const { rows } = await admin.query(
      `select mail_record_address_candidates(data->'fields') as found
       from record_store_entries where organization_id = $1 and kind = 'record'`,
      [ctx.orgId],
    );
    expect(rows).toEqual([{ found: ["a@example.test"] }]);
  });

  it("goes with the organization", async () => {
    const { ctx } = await fill();
    await admin.query("delete from organizations where id = $1", [ctx.orgId]);
    expect(await counts(ctx.orgId)).toEqual({ ...empty, jobs: 0 });
  });
});
