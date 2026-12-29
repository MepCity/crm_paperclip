import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  onTestFinished,
  vi,
} from "vitest";

/** The permission everything is asked for under. */
const NOW = new Date().toISOString();
const actor = {
  orgId: "org-write-example",
  orgSlug: "example",
  orgName: "Example",
  userId: "user-example",
  role: "admin" as const,
};
const { restore } = vi.hoisted(() => ({ restore: vi.fn(async () => "draft-1") }));
vi.mock("@crm/core", async (original) => ({
  ...(await original<typeof import("@crm/core")>()),
  getSession: vi.fn(async () => ({ user: { id: actor.userId } })),
  requireOrgContext: vi.fn(async (_headers: Headers, slug: string) => {
    if (slug !== actor.orgSlug) {
      const { NotFoundError } = await import("@crm/core/errors");
      throw new NotFoundError();
    }
    return { ...actor };
  }),
}));

vi.mock("./drafts", () => ({ getDraftStore: () => ({ restore }) }));
vi.mock("@/lib/records", async (original) => ({
  ...(await original<typeof import("@/lib/records")>()),
  getRecordService: () => ({ locking: { assertAllowed: async () => {} } }),
}));

vi.mock("./permission", () => ({
  maySendMail: async () => true,
  assertMaySendMail: async () => {},
}));

import { getSession } from "@crm/core";
import { errorText, ValidationError } from "@crm/core/errors";
import { MAX_OUTBOUND_ATTACHMENT_BYTES, MAX_OUTBOUND_RECIPIENTS } from "@crm/core/mail/outbox";
import { installRecordRestrictions } from "@crm/core/records/restrictions";
import { DELETE, POST as LINK } from "@/app/crm/v2.2/mail/messages/[id]/links/route";
import { PUT, DELETE as WITHDRAW } from "@/app/crm/v2.2/mail/messages/[id]/schedule/route";
import { PATCH } from "@/app/crm/v2.2/mail/messages/[id]/sharing/route";
import { PATCH as MARK, POST } from "@/app/crm/v2.2/mail/messages/route";
import { createMailState, keepMailInMemory, type MemoryMailState } from "./memory-state";
import { mailProvider } from "./provider";
import { createMailSeed } from "./seed";
import { mailReadSource } from "./service";
import { mailStates } from "./state";
import { mailWriteSource } from "./write";

let state: Awaited<ReturnType<typeof createMailState>>;
let putBody: MockInstance<MemoryMailState["repository"]["putBody"]>;
let canReadRecord = vi.fn(async () => true);
const contentOf = async (id: string) =>
  (await state.repository.contents(actor.orgId, [id])).get(id);
const payload = () => ({
  idempotencyKey: "example-send",
  mailboxId: "mailbox-demo",
  from: { address: "sender@example.test" },
  to: [{ address: "recipient@example.test" }],
  subject: "Example subject",
  body: "Example body",
  permission: NOW,
});
const call = (
  method = "POST",
  body: unknown = payload(),
  id = "message-demo-1",
  headers: Record<string, string> = {},
) => {
  const request = new Request("http://crm.test/crm/v2.2/mail/messages", {
    method,
    headers: { Origin: "http://localhost:3000", "X-CRM-ORG": "example", ...headers },
    body: JSON.stringify(body),
  });
  const context = { params: Promise.resolve({ id }) };
  return method === "PATCH"
    ? PATCH(request, context)
    : method === "DELETE"
      ? DELETE(request, context)
      : POST(request, context);
};
const link = (body: unknown, id = "message-demo-1") =>
  LINK(
    new Request("http://crm.test/crm/v2.2/mail/messages/links", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "X-CRM-ORG": "example" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

const reading = (mode: "open" | "closed") => ({
  mode,
  testAddress: null,
  askedAt: new Date().toISOString(),
  since: NOW,
  isStale: false,
  isStaleForTest: false,
});
beforeEach(async () => {
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgres://localhost/example");
  vi.stubEnv("APP_SECRET", "x".repeat(40));
  vi.stubEnv("MAIL_TEST_RECIPIENT", "recipient@example.test");
  actor.userId = "user-example";
  state = await createMailState(actor, { includeMessages: true });
  putBody = vi.spyOn(state.repository, "putBody");
  canReadRecord = vi.fn(async () => true);
  state.repository.mailSending = async () => reading("open");
  vi.spyOn(mailStates, "open").mockImplementation(async () => state);
  vi.spyOn(mailWriteSource, "create").mockImplementation(async () => ({
    ...state,
    recordAddressLookup: { findByAddress: async () => [] },
    canReadRecord,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("mail write HTTP routes", () => {
  it("keeps the design of a message, cleaned, beside its text", async () => {
    const bodyHtml = '<div data-block="page"><b>Hi</b><script>x()</script></div>';
    const sent = await call("POST", { ...payload(), bodyHtml });
    expect(sent.status).toBe(200);
    const { id } = (await sent.json()).data;
    expect(await contentOf(id)).toMatchObject({
      body: "Example body",
      bodyHtml: '<div data-block="page"><b>Hi</b></div>',
    });
    // The same key with another design is another message.
    expect((await call("POST", { ...payload(), bodyHtml: "<i>Hi</i>" })).status).toBe(400);
  });

  it("queues once, stores body privately and returns the same result on replay", async () => {
    const first = await call();
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const result = await first.json();
    expect(result).toEqual({
      data: { id: "example-send-draft", status: "queued", scheduledAt: null },
    });
    expect(await (await call()).json()).toEqual(result);
    const snapshot = await state.repository.read(actor.orgId);
    expect(snapshot.outbox).toHaveLength(1);
    const draft = snapshot.messages.find((row) => row.id === result.data.id);
    expect(await contentOf(draft?.id ?? "")).toEqual({
      body: "Example body",
      unread: false,
      starred: false,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /bodyRef|blobRef|organizationId|mailboxId|outbox|credential|provider/,
    );
    expect(
      await state.queue.claim({ workerId: "test-worker", limit: 10, leaseMs: 1000 }),
    ).toHaveLength(1);
  });
  it("serializes simultaneous replays and rejects different content for the same key", async () => {
    const replies = await Promise.all([call(), call()]);
    expect(replies.map((r) => r.status)).toEqual([200, 200]);
    expect(await replies[0]?.json()).toEqual(await replies[1]?.json());
    expect((await call("POST", { ...payload(), body: "Different body" })).status).toBe(400);
    expect(putBody).toHaveBeenCalledTimes(1);
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(1);
  });
  it("schedules the queue job and parses normalized free-text recipients", async () => {
    const scheduledAt = "2099-01-01T10:00:00Z";
    const response = await call("POST", {
      ...payload(),
      to: "Example <RECIPIENT@example.test>",
      scheduledAt,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { scheduledAt } });
    const snapshot = await state.repository.read(actor.orgId);
    expect(snapshot.messages.at(-1)?.to).toEqual([
      { address: "recipient@example.test", name: "Example" },
    ]);
    expect(
      await state.queue.claim({ workerId: "test-worker", limit: 10, leaseMs: 1000 }),
    ).toHaveLength(0);
  });
  it("asks for one message to each recipient when several would share an unsubscribe link", async () => {
    vi.spyOn(mailProvider, "recipientGuard").mockResolvedValue(new Date().toISOString());
    const message = {
      ...payload(),
      bodyHtml: '<p><a href="${Unsubscribe.Default}">Leave</a></p>',
      cc: "Copy@example.test; RECIPIENT@example.test",
      bcc: "hidden@example.test",
      scheduledAt: "2099-01-01T10:00:00Z",
    };
    const refused = await call("POST", message);
    expect(refused.status).toBe(400);
    expect((await refused.json()).details.fields.body[0]).toContain("belongs to one person");
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);

    const sent = await call("POST", { ...message, separately: true });
    expect(sent.status).toBe(200);
    // A repeated request writes nothing twice.
    expect(await (await call("POST", { ...message, separately: true })).json()).toEqual(
      await sent.json(),
    );
    const { messages, outbox } = await state.repository.read(actor.orgId);
    const written = messages.filter(({ id }) => outbox.some(({ messageId }) => messageId === id));
    expect(written.map(({ to, cc, bcc }) => [to.map(({ address }) => address), cc, bcc])).toEqual([
      [["recipient@example.test"], [], []],
      [["copy@example.test"], [], []],
      [["hidden@example.test"], [], []],
    ]);
    expect(outbox.map(({ scheduledAt }) => scheduledAt)).toEqual(
      Array(3).fill(message.scheduledAt),
    );
    // One person may keep the link.
    const one = { ...message, idempotencyKey: "one", cc: "", bcc: "" };
    expect((await call("POST", one)).status).toBe(200);
  });
  it("requires session, organization membership and same origin before source access", async () => {
    const source = vi.mocked(mailWriteSource.create);
    vi.mocked(getSession).mockResolvedValueOnce(null as never);
    expect((await call()).status).toBe(401);
    expect(
      (await call("POST", payload(), undefined, { Origin: "https://other.test" })).status,
    ).toBe(403);
    expect((await call("POST", payload(), undefined, { "X-CRM-ORG": "" })).status).toBe(400);
    expect((await call("POST", payload(), undefined, { "X-CRM-ORG": "other" })).status).toBe(404);
    expect(source).not.toHaveBeenCalled();
  });
  it("denies another mailbox owner even for admin and hides missing mailboxes", async () => {
    actor.userId = "other-user";
    expect((await call()).status).toBe(403);
    expect((await call("POST", { ...payload(), mailboxId: "missing" })).status).toBe(404);
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);
    expect(putBody).not.toHaveBeenCalled();
  });
  it.each([
    { to: [] },
    { to: "invalid" },
    {
      to: Array.from({ length: MAX_OUTBOUND_RECIPIENTS + 1 }, () => ({
        address: "recipient@example.test",
      })),
    },
    { body: "é".repeat(524289) },
    { bodyRef: "client-private-reference" },
    { scheduledAt: "not-a-date" },
    {
      attachments: [
        {
          id: "file",
          name: "example.txt",
          size: MAX_OUTBOUND_ATTACHMENT_BYTES + 1,
          contentType: "text/plain",
          blobRef: "private-file",
        },
      ],
    },
    {
      attachments: [
        {
          id: "file",
          name: "example.exe",
          size: 1,
          contentType: "application/octet-stream",
          blobRef: "private-file",
        },
      ],
    },
  ])("rejects invalid compose without enqueuing", async (change) => {
    const response = await call("POST", { ...payload(), ...change });
    expect([400, 422]).toContain(response.status);
    expect(await response.json()).toMatchObject({
      status: "error",
      details: { fields: expect.any(Object) },
    });
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);
    expect(putBody).not.toHaveBeenCalled();
  });
  it("sends nothing to somebody the compliance settings keep mail from", async () => {
    const text = errorText("mailStopped", "The compliance settings allow no mail to this person.");
    installRecordRestrictions({
      assertEditable: async () => {},
      callGuard: async () => undefined,
      assertMail: async (_ctx, { to }) => {
        if (to?.includes("recipient@example.test")) throw new ValidationError({ to: [text] }, text);
      },
    });
    onTestFinished(() => installRecordRestrictions(undefined));
    const response = await call();
    expect(response.status).toBe(400);
    expect((await response.json()).details.fields).toEqual({
      to: ["The compliance settings allow no mail to this person."],
    });
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);
  });
  it.each([[{ cc: [{ address: "other@example.test" }] }], [{ bcc: "other@example.test" }]])(
    "refuses a message when one recipient is not allowed",
    async (change) => {
      const response = await call("POST", { ...payload(), ...change });
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body).toMatchObject({ code: "recipient_not_allowed" });
      expect(body.message).toContain("only the allowed test address");
      expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);
    },
  );
  it("reaches nobody outside production without a test recipient, even when sending is open", async () => {
    vi.stubEnv("MAIL_TEST_RECIPIENT", "");
    expect((await call()).status).toBe(409);
    vi.stubEnv("NODE_ENV", "production");
    expect((await call()).status).toBe(200);
  });
  it.each([
    ["closed", async () => reading("closed"), 409],
    ["never chosen", async () => undefined, 409],
    ["unreadable", async () => Promise.reject(new Error("database")), 500],
  ])("sends nothing while the permission is %s", async (_name, mailSending, status) => {
    state.repository.mailSending = mailSending;
    const response = await call();
    expect(response.status).toBe(status);
    if (status === 409) {
      const body = await response.json();
      expect(body.code).toBe("mail_sending_closed");
      expect(body.message).toContain("Settings > Channels > Email > Organization Emails");
    }
    expect((await state.repository.read(actor.orgId)).outbox).toHaveLength(0);
  });
  it("accepts the UTF-8 body boundary and outbound total attachment boundary", async () => {
    const attachments = [1, 2].map((id) => ({
      id: `file-${id}`,
      name: "example.txt",
      size: MAX_OUTBOUND_ATTACHMENT_BYTES / 2,
      contentType: "text/plain",
      blobRef: `private-${id}`,
    }));
    expect(
      (await call("POST", { ...payload(), body: "é".repeat(524288), attachments })).status,
    ).toBe(200);
    expect((await state.repository.read(actor.orgId)).attachments).toHaveLength(3);
  });
  it("requires ownership to share and persists both sharing states", async () => {
    for (const shared of [true, false]) {
      const response = await call("PATCH", { shared });
      expect(response.status).toBe(200);
      expect((await state.repository.read(actor.orgId)).messages[0]?.sharedByOwner).toBe(shared);
    }
    actor.userId = "other-user";
    expect((await call("PATCH", { shared: true })).status).toBe(403);
    expect((await call("PATCH", { shared: true }, "missing")).status).toBe(404);
  });
  it("links and unlinks only records readable now, with no internal metadata in responses", async () => {
    const target = { module: "leads", recordId: "example-record" };
    const added = await link(target);
    expect(added.status).toBe(200);
    expect(await added.json()).toEqual({ data: { id: "message-demo-1", ...target, linked: true } });
    expect((await state.repository.read(actor.orgId)).links).toHaveLength(1);
    canReadRecord.mockResolvedValue(false);
    expect((await link(target)).status).toBe(404);
    expect((await call("DELETE", target)).status).toBe(404);
    expect((await state.repository.read(actor.orgId)).links).toHaveLength(1);
    canReadRecord.mockResolvedValue(true);
    expect((await call("DELETE", target)).status).toBe(200);
    expect((await state.repository.read(actor.orgId)).links).toHaveLength(0);
    actor.userId = "other-user";
    expect((await link(target)).status).toBe(403);
    expect((await call("DELETE", target)).status).toBe(403);
  });
  it.each(["PATCH", "DELETE", "POST"])(
    "maps malformed JSON to validation for %s",
    async (method) => {
      const handler = method === "PATCH" ? PATCH : method === "DELETE" ? DELETE : POST;
      const response = await handler(
        new Request("http://crm.test/", {
          method,
          headers: { Origin: "http://localhost:3000", "X-CRM-ORG": "example" },
          body: "{",
        }),
        { params: Promise.resolve({ id: "message-demo-1" }) },
      );
      expect(response.status).toBe(400);
    },
  );
  it("supports manual deal links", async () => {
    const target = { module: "deals", recordId: "example-record" };
    expect((await link(target)).status).toBe(200);
    expect((await state.repository.read(actor.orgId)).links).toEqual([
      expect.objectContaining(target),
    ]);
    expect((await call("DELETE", target)).status).toBe(200);
  });
  const send = (method: string, body?: unknown) =>
    new Request("http://crm.test/crm/v2.2/mail/messages", {
      method,
      headers: { Origin: "http://localhost:3000", "X-CRM-ORG": "example" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  it("lets only the owner mark mail as read, unread or starred", async () => {
    vi.spyOn(mailReadSource, "create").mockResolvedValue({
      ...state,
      recordAddressLookup: { findByAddress: async () => [] },
      canReadRecord: async () => true,
    });
    const ids = ["message-demo-1"];
    const mark = (body: unknown) => MARK(send("PATCH", body), {});
    expect((await mark({ ids, unread: true, starred: true })).status).toBe(200);
    expect(await contentOf("message-demo-1")).toMatchObject({ unread: true, starred: true });
    expect((await mark({ ids, unread: false })).status).toBe(200);
    expect(await contentOf("message-demo-1")).toMatchObject({ unread: false, starred: true });
    for (const wrong of [{ ids }, { ids: [], unread: true }, { ids, unread: true, folder: "x" }])
      expect((await mark(wrong)).status).toBe(400);
    await state.repository.setShared(actor.orgId, "message-demo-1", true);
    actor.userId = "someone-else";
    expect((await mark({ ids, unread: true })).status).toBeGreaterThanOrEqual(403);
    expect((await contentOf("message-demo-1"))?.unread).toBe(false);
  });

  it("gives a waiting message another time, and makes it a draft when it is taken back", async () => {
    const record = { module: "Quotes", id: "quote-1" };
    const planned = { ...payload(), scheduledAt: "2099-01-01T00:00:00.000Z", record };
    const { id } = (await (await call("POST", planned)).json()).data;
    expect(await state.repository.links(actor.orgId, [id])).toMatchObject([
      { module: "quotes", recordId: "quote-1", source: "manual" },
    ]);
    const context = { params: Promise.resolve({ id }) };
    const at = (scheduledAt: string) => PUT(send("PUT", { scheduledAt }), context);
    expect((await at("2020-01-01T00:00:00.000Z")).status).toBe(400);
    const moved = await at("2098-01-01T00:00:00.000Z");
    expect(await moved.json()).toEqual({ data: { id, scheduledAt: "2098-01-01T00:00:00.000Z" } });
    const back = await WITHDRAW(send("DELETE"), context);
    expect(await back.json()).toEqual({ data: { draftId: "draft-1" } });
    expect(restore).toHaveBeenCalledTimes(1);
    expect((await state.repository.read(actor.orgId)).outbox).toMatchObject([
      { status: "cancelled" },
    ]);
    const late = await at("2098-01-01T00:00:00.000Z");
    expect(late.status).toBe(400);
    expect(JSON.stringify(await late.json())).toContain("it cannot be changed");
  });

  it("rejects invalid sharing and link shapes", async () => {
    expect((await call("PATCH", { shared: "true" })).status).toBe(400);
    expect((await link({ module: "unsupported", recordId: "example-record" })).status).toBe(400);
    expect((await call("DELETE", { module: "leads" })).status).toBe(400);
  });
  it("ignores foreign-tenant rows even if an adapter accidentally returns them", async () => {
    const read = state.repository.read.bind(state.repository);
    state.repository.read = async (org) => {
      const data = await read(org);
      return {
        ...data,
        mailboxes: data.mailboxes.map((m) => ({ ...m, organizationId: "foreign-org" })),
        messages: data.messages.map((m) => ({ ...m, organizationId: "foreign-org" })),
      };
    };
    expect((await call()).status).toBe(404);
    expect((await call("PATCH", { shared: true })).status).toBe(404);
    expect((await link({ module: "leads", recordId: "example-record" })).status).toBe(404);
    expect((await call("DELETE", { module: "leads", recordId: "example-record" })).status).toBe(
      404,
    );
  });
  it("uses one tenant state across actual read/write source instances", async () => {
    vi.mocked(mailWriteSource.create).mockRestore();
    const open = keepMailInMemory();
    const context = { ...actor, orgId: "org-state-example" };
    const first = await mailWriteSource.create(context);
    const second = await mailWriteSource.create(context);
    expect(first.repository).toBe(second.repository);
    const seed = await createMailSeed(context, { includeMessages: true });
    const { messages, mailboxes, threads } = await seed.repository.read(context.orgId);
    const [message, mailbox, thread] = [messages[0], mailboxes[0], threads[0]];
    if (!message || !mailbox || !thread) throw new Error("Missing test message");
    await first.repository.createMailbox(mailbox);
    await first.repository.putThread(thread);
    await first.repository.upsertMessage(message);
    await first.repository.setShared(context.orgId, "message-demo-1", true);
    const reader = await mailReadSource.create(context);
    expect(
      (await reader.repository.findMessage(context.orgId, "message-demo-1"))?.sharedByOwner,
    ).toBe(true);
    const foreign = await mailWriteSource.create({ ...context, orgId: "org-state-other" });
    expect(foreign.repository).not.toBe(first.repository);
    expect(
      (await (await open({ orgId: "org-state-other" })).repository.read(context.orgId)).messages,
    ).toEqual([]);
  });
});
