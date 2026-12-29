import { createHash, randomUUID } from "node:crypto";
import {
  acceptInvitation,
  createInvitation,
  getSession,
  handleAuthRequest,
  removeMember,
  withOrg,
} from "@crm/core";
import { listProfiles, setMemberAccess } from "@crm/core/access";
import { outboxReminderMail } from "@crm/core/activity-automation";
import { complianceSettings, erasePerson, saveComplianceSettings } from "@crm/core/compliance";
import { NO_COMPLIANCE } from "@crm/core/compliance/model";
import { fence, type HandlerContext } from "@crm/core/jobs";
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE, type GmailMessage } from "@crm/core/mail/gmail";
import {
  createMailOutbox,
  createMailSendHandler,
  mailSendJobDefinition,
} from "@crm/core/mail/outbox";
import { organizationSenderId } from "@crm/core/mail/sender-name";
import { chargeMailboxReceive, createPostgresCredentialStore } from "@crm/core/mail/storage";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import {
  addAccessTestMember,
  createTestOrganization as createClosedOrganization,
  createTestUser,
  runDueJobs,
  setTestMailSending,
} from "@crm/core/testing";
import { closeDb, createDb, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import {
  PATCH as changeAddress,
  GET as listAddresses,
} from "@/app/api/definitions/[orgSlug]/organization-addresses/route";
import { GET as callback } from "@/app/api/mail/google/callback/route";
import EmailConfigurationTabPage from "@/app/crm/[orgSlug]/settings/email-configuration/[tab]/page";
import { DELETE as disconnect } from "@/app/crm/v2.2/mail/mailboxes/[id]/route";
import { POST as connect } from "@/app/crm/v2.2/mail/mailboxes/google/connect/route";
import { GET as list } from "@/app/crm/v2.2/mail/mailboxes/route";
import { GET as attachment } from "@/app/crm/v2.2/mail/messages/[id]/attachments/[attachmentId]/route";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { definitionPorts } from "@/lib/definitions/ports";
import { getRecordService } from "@/lib/records";
import { jobCatalog, jobQueue, mailReceiveQueue } from "@/server/automation/queue";
import { runAppJobs } from "@/server/automation/testing";
import { blobs } from "@/server/documents/service";
import { createMassMail, getMassMail, previewAudience } from "@/server/mass-mail/service";
import { stickyNotes } from "@/server/sticky-notes";
import { automationOutbox } from "./automation-outbox";
import { getDraftStore } from "./drafts";
import { mailProvider } from "./provider";
import {
  googleReceiveHandler,
  requestGoogleReceiving,
  shouldRunReceivingWorker,
} from "./receiving";
import { listMailConversations, readMailContent } from "./service";
import { mailState } from "./state";
import { getTemplateStore } from "./templates";
import { sendWorkflowMail } from "./workflow";

const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: { current: new Headers() } }));
vi.mock("next/headers", async (original) => ({
  ...(await original<typeof import("next/headers")>()),
  headers: async () => requestHeaders.current,
}));

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const base = "/crm/v2.2/mail";
const account = "mailbox@example.test";
const allowed = "allowed@example.test";
const code = "private-authorization-code";
const refresh = "private-refresh-token";
const access = "private-access-token";
const providerBody = "private-provider-body";
const clientSecret = "private-client-secret";
const bothScopes = `${GMAIL_SEND_SCOPE} ${GMAIL_READ_SCOPE}`;
const { repository } = mailState;
/** Sending is open for the organization; `MAIL_TEST_RECIPIENT` still limits this server. */
async function createTestOrganization(...input: Parameters<typeof createClosedOrganization>) {
  const created = await createClosedOrganization(...input);
  await setTestMailSending(created.ctx);
  return created;
}
const storedCredentials = (ctx: Parameters<typeof withOrg>[0], id: string) =>
  withOrg(
    ctx,
    async (tx) =>
      (
        await tx.execute(sql`
    SELECT 1 FROM mail_credentials WHERE organization_id = ${ctx.orgId} AND mailbox_id = ${id}
  `)
      ).rows.length,
  );

function fakeGoogle() {
  const calls = {
    verifier: "",
    sends: [] as string[],
    revoked: [] as string[],
    threads: [] as (string | undefined)[],
    full: [] as string[],
    minimal: [] as string[],
    sendBearers: [] as string[],
    aliasBearers: [] as string[],
  };
  const tokens = new Map<string, string>();
  const grant = {
    scope: bothScopes,
    refresh: refresh as string | undefined,
    address: account,
    access,
    aliases: [] as { sendAsEmail: string; isPrimary?: boolean; verificationStatus?: string }[],
    revokeAccess: false,
    lostAnswer: false,
    sendId: undefined as string | undefined,
    sentThreadId: undefined as string | undefined,
    beforeSend: async (): Promise<Response | undefined> => undefined,
    beforeProfile: async () => {},
    beforeRefresh: async () => {},
  };
  const inbound = {
    head: "100",
    messages: new Map<string, GmailMessage>(),
    history: [] as string[],
    historyExpired: false,
    limit: 0,
    beforeFull: async (_id: string) => {},
  };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("http://127.0.0.1:8810");
    expect(init?.redirect).toBe("error");
    const body = new URLSearchParams(String(init?.body ?? ""));
    switch (url.pathname) {
      case "/token": {
        if (body.get("grant_type") === "authorization_code") {
          calls.verifier = body.get("code_verifier") ?? "";
          expect(body.get("code")).toBe(code);
          expect(body.get("redirect_uri")).toBe(`${origin}/api/mail/google/callback`);
          expect(body.get("client_secret")).toBe(clientSecret);
          if (grant.refresh) tokens.set(grant.refresh, grant.access);
          return Response.json({
            access_token: grant.access,
            refresh_token: grant.refresh,
            scope: grant.scope,
          });
        }
        if (grant.revokeAccess)
          return Response.json({ error_description: providerBody }, { status: 400 });
        await grant.beforeRefresh();
        const token = tokens.get(body.get("refresh_token") ?? "");
        if (!token) throw new Error("Unexpected refresh token");
        return Response.json({ access_token: token, expires_in: 3600 });
      }
      case "/revoke":
        calls.revoked.push(body.get("token") ?? "");
        return new Response(null, { status: 200 });
      case "/gmail/v1/users/me/profile":
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${grant.access}`);
        await grant.beforeProfile();
        return Response.json({
          emailAddress: grant.address,
          historyId: inbound.head,
          extra: providerBody,
        });
      case "/gmail/v1/users/me/settings/sendAs":
        calls.aliasBearers.push(new Headers(init?.headers).get("authorization") ?? "");
        return Response.json({ sendAs: grant.aliases });
      case "/gmail/v1/users/me/messages/send": {
        const authorization = new Headers(init?.headers).get("authorization") ?? "";
        expect([...tokens.values()].map((token) => `Bearer ${token}`)).toContain(authorization);
        calls.sendBearers.push(authorization);
        const { raw, threadId } = JSON.parse(String(init?.body)) as {
          raw: string;
          threadId?: string;
        };
        calls.threads.push(threadId);
        calls.sends.push(Buffer.from(raw, "base64url").toString("utf8"));
        if (grant.lostAnswer) throw new Error(`${providerBody} ${access}`);
        const refused = await grant.beforeSend();
        if (refused) return refused;
        return Response.json({
          id:
            grant.sendId ??
            (calls.sends.length === 1 ? "accepted-message" : `accepted-${calls.sends.length}`),
          threadId: grant.sentThreadId,
          extra: providerBody,
        });
      }
      case "/gmail/v1/users/me/messages": {
        const window = [...inbound.messages.values()].filter(
          (m) =>
            m.labelIds?.some((label) => label === "INBOX" || label === "SENT") &&
            !m.labelIds?.some((label) => ["SPAM", "TRASH", "DRAFT"].includes(label)),
        );
        const start = Number(url.searchParams.get("pageToken") ?? 0);
        const messages = window.slice(start, start + 12).map(({ id }) => ({ id }));
        return Response.json({
          messages,
          nextPageToken: window.length > start + 12 ? String(start + 12) : undefined,
        });
      }
      case "/gmail/v1/users/me/history":
        if (inbound.historyExpired) {
          inbound.historyExpired = false;
          return Response.json({ private: providerBody }, { status: 404 });
        }
        return Response.json({
          historyId: inbound.head,
          history: [{ messages: inbound.history.map((id) => ({ id })) }],
        });
      default: {
        const match = /\/messages\/([^/]+)(?:\/attachments\/([^/]+))?$/.exec(url.pathname);
        if (!match) throw new Error("Unexpected Google endpoint");
        if (inbound.limit)
          return Response.json(
            {
              private: providerBody,
              ...(inbound.limit === 403
                ? { error: { errors: [{ reason: "userRateLimitExceeded" }] } }
                : {}),
            },
            {
              status: inbound.limit,
              headers: { "retry-after": "11" },
            },
          );
        if (match[2] === "small") {
          return Response.json({ data: Buffer.from("%PDF-1.7\n").toString("base64url") });
        }
        const id = match[1] ?? "";
        const minimal = url.searchParams.get("format") === "minimal";
        if (minimal) calls.minimal.push(id);
        const message = inbound.messages.get(id);
        if (!message) return Response.json({}, { status: 404 });
        if (minimal) {
          return Response.json({ id: message.id, labelIds: message.labelIds });
        }
        calls.full.push(message.id);
        await inbound.beforeFull(message.id);
        return Response.json(message);
      }
    }
  });
  vi.stubGlobal("fetch", fetcher);
  return { calls, grant, fetcher, inbound };
}

beforeEach(() => {
  const runtime = new URL(process.env.DATABASE_URL ?? "");
  runtime.username = "crm_app";
  runtime.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", runtime.toString());
  vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
  vi.stubEnv("GMAIL_OAUTH_CLIENT_ID", "test-client");
  vi.stubEnv("GMAIL_OAUTH_CLIENT_SECRET", clientSecret);
  vi.stubEnv("GMAIL_OAUTH_SCOPES", undefined);
  vi.stubEnv("SECRET_BOX_KEYS", `test-key:${Buffer.alloc(32, 7).toString("base64")}`);
  vi.stubEnv("SECRET_BOX_ACTIVE_KEY_ID", "test-key");
  vi.stubEnv("MAIL_TEST_RECIPIENT", allowed);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Actor = { headers: Headers; user: { id: string; email: string } };
function headers(actor: Actor, slug: string, requestOrigin = origin) {
  const result = new Headers(actor.headers);
  result.set("X-CRM-ORG", slug);
  result.set("Origin", requestOrigin);
  return result;
}

async function begin(actor: Actor, slug: string, receive = true) {
  const response = await connect(
    new Request(`${origin}${base}/mailboxes/google/connect`, {
      method: "POST",
      headers: headers(actor, slug),
      body: JSON.stringify({ receive }),
    }),
    {},
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Set-Cookie")).toMatch(/HttpOnly; SameSite=Lax/);
  const data = (await response.json()) as { data: { url: string } };
  const url = new URL(data.data.url);
  const cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
  expect(url.origin).toBe("http://127.0.0.1:8810");
  expect(url.searchParams.get("login_hint")).toBe(actor.user.email);
  expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/mail/google/callback`);
  const state = url.searchParams.get("state") ?? "";
  return { state, cookie, url };
}

async function finish(actor: Actor, cookie: string, values: Record<string, string>) {
  const incoming = new Headers(actor.headers);
  if (cookie) incoming.set("Cookie", `${incoming.get("Cookie")}; ${cookie}`);
  // A different request host must never affect the exchange's redirect URI or final destination.
  const response = await callback(
    new Request(
      `https://callback.example.test/api/mail/google/callback?${new URLSearchParams(values)}`,
      { headers: incoming },
    ),
  );
  expect(response.status).toBe(303);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  return response.headers.get("Location");
}

function expectResult(location: string | null, slug: string, result: string) {
  expect(location).toBe(
    `/crm/${slug}/settings/email-configuration/email-settings?connection=${result}`,
  );
}

async function connectMailbox(actor: Actor, slug: string) {
  const pending = await begin(actor, slug);
  expectResult(
    await finish(actor, pending.cookie, { state: pending.state, code }),
    slug,
    "connected",
  );
  return pending;
}

const disconnectAs = (actor: Actor, slug: string, id: string) =>
  disconnect(
    new Request(`${origin}${base}/mailboxes/${id}`, {
      method: "DELETE",
      headers: headers(actor, slug),
    }),
    { params: Promise.resolve({ id }) },
  );

it("binds, consumes and persists a grant while exposing only the public mailbox", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  const pending = await begin(admin, ctx.orgSlug);
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(
      sql`SELECT state_hash, sealed_verifier FROM mail_oauth_attempts WHERE user_id = ${ctx.userId}`,
    ),
  );
  const requests = await Promise.all([
    finish(admin, pending.cookie, { state: pending.state, code }),
    finish(admin, pending.cookie, { state: pending.state, code }),
  ]);
  expect(requests.map((value) => value?.split("=").at(-1)).sort()).toEqual([
    "connected",
    "invalid",
  ]);
  expect(rows[0]?.state_hash).toBe(createHash("sha256").update(pending.state).digest("hex"));
  expect(String(rows[0]?.sealed_verifier)).not.toContain(google.calls.verifier);
  expect(createHash("sha256").update(google.calls.verifier).digest("base64url")).toBe(
    pending.url.searchParams.get("code_challenge"),
  );
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box?.credentialRef) throw new Error("Missing stored mailbox");
  expect(box).toMatchObject({ address: account, status: "connected" });
  const sealed = await createPostgresCredentialStore(ctx.orgId).get(box.credentialRef);
  expect(sealed).toMatch(/^v1[.]/);
  expect(sealed).not.toContain(refresh);
  const response = await list(
    new Request(`${origin}${base}/mailboxes`, { headers: headers(admin, ctx.orgSlug) }),
    {},
  );
  const result = await response.json();
  expect(result).toEqual({
    data: [{ id: box.id, address: account, name: admin.user.name }],
    sending: "test",
    permission: expect.any(String),
  });
  const publicData = JSON.stringify([requests, result, pending.url.href, pending.cookie]);
  for (const secret of [code, google.calls.verifier, refresh, access, providerBody, clientSecret])
    expect(publicData).not.toContain(secret);
});

it("blocks missing, wrong, expired, another user, another session and another organization state", async () => {
  const google = fakeGoogle();
  const password = randomUUID();
  const user = await createTestUser({ password });
  const { ctx, admin } = await createTestOrganization(user);
  const otherOrg = await createTestOrganization(user);
  const otherUser = await addAccessTestMember(ctx);
  const pending = await begin(admin, ctx.orgSlug);
  const login = await handleAuthRequest(
    new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: user.user.email, password }),
    }),
  );
  expect(login.ok).toBe(true);
  const otherSession = {
    user: user.user,
    headers: new Headers({
      Cookie: login.headers.get("Set-Cookie")?.split(";")[0] ?? "",
    }),
  };
  const separateSession = await getSession(otherSession.headers);
  expect(separateSession?.sessionId).toBeTruthy();
  expect(separateSession?.sessionId).not.toBe((await getSession(admin.headers))?.sessionId);
  expectResult(await finish(admin, pending.cookie, { code }), ctx.orgSlug, "invalid");
  expectResult(
    await finish(admin, pending.cookie, { code, state: "x".repeat(43) }),
    ctx.orgSlug,
    "invalid",
  );
  expectResult(
    await finish(otherUser, pending.cookie, { code, state: pending.state }),
    ctx.orgSlug,
    "invalid",
  );
  expectResult(
    await finish(otherSession, pending.cookie, { code, state: pending.state }),
    ctx.orgSlug,
    "invalid",
  );
  const other = await begin(admin, otherOrg.ctx.orgSlug);
  expectResult(
    await finish(admin, other.cookie, { code, state: pending.state }),
    otherOrg.ctx.orgSlug,
    "invalid",
  );
  await withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE mail_oauth_attempts
    SET expires_at = now() - interval '1 second' WHERE organization_id = ${ctx.orgId}`),
  );
  expectResult(
    await finish(admin, pending.cookie, { code, state: pending.state }),
    ctx.orgSlug,
    "invalid",
  );
  expect(await repository.mailboxesOf(ctx.orgId, ctx.userId)).toEqual([]);
  expect(await repository.mailboxesOf(otherOrg.ctx.orgId, ctx.userId)).toEqual([]);
  expect(google.fetcher).not.toHaveBeenCalled();
});

it("handles denial before token exchange and consumes the attempt", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  const attempt = await begin(admin, ctx.orgSlug);
  expectResult(
    await finish(admin, attempt.cookie, { state: attempt.state, error: "access_denied" }),
    ctx.orgSlug,
    "denied",
  );
  expectResult(
    await finish(admin, attempt.cookie, { state: attempt.state, code }),
    ctx.orgSlug,
    "invalid",
  );
  expect(google.fetcher).not.toHaveBeenCalled();
});

it.each([
  ["missing_read", GMAIL_SEND_SCOPE, refresh],
  ["missing_send", GMAIL_READ_SCOPE, refresh],
  ["missing_both", "", refresh],
  ["missing_refresh", bothScopes, access],
])("rejects Google grants with %s and revokes them", async (result, scope, revoked) => {
  const google = fakeGoogle();
  google.grant.scope = scope;
  if (result === "missing_refresh") google.grant.refresh = undefined;
  const { ctx, admin } = await createTestOrganization();
  const attempt = await begin(admin, ctx.orgSlug);
  expectResult(
    await finish(admin, attempt.cookie, { state: attempt.state, code }),
    ctx.orgSlug,
    result,
  );
  expect(await repository.mailboxesOf(ctx.orgId, ctx.userId)).toEqual([]);
  expect(google.calls.revoked).toEqual([revoked]);
});

it("checks membership before exchanging and again before storing a token", async () => {
  const google = fakeGoogle();
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  const first = await begin(member, ctx.orgSlug);
  await removeMember(ctx, { userId: member.user.id });
  expectResult(
    await finish(member, first.cookie, { state: first.state, code }),
    ctx.orgSlug,
    "invalid",
  );
  expect(google.fetcher).not.toHaveBeenCalled();

  const leaving = await addAccessTestMember(ctx);
  const second = await begin(leaving, ctx.orgSlug);
  google.grant.beforeProfile = async () => {
    await removeMember(ctx, { userId: leaving.user.id });
  };
  expectResult(
    await finish(leaving, second.cookie, { state: second.state, code }),
    ctx.orgSlug,
    "failed",
  );
  expect(google.calls.revoked).toEqual([refresh]);
  expect(await repository.mailboxesOf(ctx.orgId, leaving.user.id)).toEqual([]);
});

it("enforces ownership, deletes credentials and retains mail and its id after reconnection", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  const owner = await addAccessTestMember(ctx);
  const peer = await addAccessTestMember(ctx);
  await connectMailbox(owner, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, owner.user.id);
  if (!box?.credentialRef) throw new Error("Missing stored mailbox");
  const item = await queueMail(owner, ctx.orgSlug, box.id);
  for (const actor of [peer, admin])
    expect((await disconnectAs(actor, ctx.orgSlug, box.id)).status).toBe(403);
  expect(google.calls.revoked).toEqual([]);
  const removed = await disconnectAs(owner, ctx.orgSlug, box.id);
  expect(removed.status).toBe(204);
  expect(removed.headers.get("Cache-Control")).toBe("no-store");
  expect(google.calls.revoked).toEqual([refresh]);
  expect(await storedCredentials(ctx, box.id)).toBe(0);
  expect(await repository.findMailbox(ctx.orgId, box.id)).toMatchObject({
    status: "disconnected",
    credentialRef: null,
  });
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "cancelled",
    lastError: "mailbox_disconnected",
  });
  expect(await listMailConversations(owner.ctx, "scheduled")).toMatchObject({
    connected: false,
    data: [{ id: item.id, state: "mailbox_disconnected" }],
  });

  google.grant.address = "second@example.test";
  google.grant.refresh = "new-refresh-token";
  await connectMailbox(owner, ctx.orgSlug);
  expect(await repository.mailboxesOf(ctx.orgId, owner.user.id)).toMatchObject([
    { id: box.id, address: "second@example.test", status: "connected" },
  ]);
  expect(await repository.findMessage(ctx.orgId, item.id)).toBeDefined();
  await work(ctx.orgId);
  expect(google.calls.sends).toEqual([]);
  const [current] = await repository.mailboxesOf(ctx.orgId, owner.user.id);
  if (!current?.credentialRef) throw new Error("Missing new credential");
  await removeMember(ctx, { userId: owner.user.id });
  expect(await storedCredentials(ctx, box.id)).toBe(0);
});

const handler = createMailSendHandler({
  ...mailState,
  ...mailProvider,
  canReadRecord: () => false,
  recordAddressLookup: { findByAddress: async () => [] },
});
const work = (organizationId: string) =>
  runDueJobs({ queue: jobQueue, catalog: jobCatalog, handlers: [handler], organizationId });

const subject = "İş Görüşmesi";
const text = "Örnek ileti";
async function submit(actor: Actor, slug: string, mailboxId: string, extra = {}) {
  const key = randomUUID();
  const { permission } = await (
    await list(new Request(`${origin}${base}/mailboxes`, { headers: headers(actor, slug) }), {})
  ).json();
  const response = await compose(
    new Request(`${origin}${base}/messages`, {
      method: "POST",
      headers: headers(actor, slug),
      body: JSON.stringify({
        idempotencyKey: key,
        mailboxId,
        from: { address: actor.user.email },
        to: [{ address: allowed }],
        subject,
        body: text,
        bodyHtml: "<p>Örnek ileti</p>",
        permission,
        ...extra,
      }),
    }),
    {},
  );
  return { key, response };
}

async function queueMail(actor: Actor, slug: string, mailboxId: string, extra = {}) {
  const { key, response } = await submit(actor, slug, mailboxId, extra);
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  return { key, id: data.id };
}

it("delivers the stored body, Turkish subject and private draft attachment with the mailbox address", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Missing stored mailbox");
  const draft = randomUUID();
  const store = getDraftStore(ctx);
  await store.save(draft, { subject, bodyHtml: "<p>Örnek ileti</p>" });
  const attachment = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10]);
  const file = await store.addAttachment(draft, {
    body: new Blob([attachment]).stream(),
    fileName: "Quote.pdf",
    mediaType: "application/pdf",
    size: attachment.length,
  });
  const item = await queueMail(admin, ctx.orgSlug, box.id, {
    from: { address: "forged@example.test", name: "Forged sender" },
    attachments: [
      { ...file, contentType: "application/pdf", blobRef: `draft:${draft}:${file.id}` },
    ],
  });
  await store.discard(draft);
  const refused = await submit(admin, ctx.orgSlug, box.id, {
    bcc: [{ address: "other@example.test" }],
  });
  expect(refused.response.status).toBe(409);
  expect(await refused.response.text()).not.toContain(allowed);
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sends).toHaveLength(1);
  const raw = google.calls.sends[0];
  expect(raw).toContain(`From: ${admin.user.name} <${account}>\r\n`);
  expect(raw).not.toContain("forged@example.test");
  expect(raw).not.toContain("Forged sender");
  expect(raw).toContain(`To: ${allowed}\r\n`);
  expect(raw).toContain(`Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`);
  expect(raw).toContain(Buffer.from(text).toString("base64"));
  expect(raw).toContain(Buffer.from("<p>Örnek ileti</p>").toString("base64"));
  expect(raw).toContain('filename="Quote.pdf"');
  expect(raw).toContain(Buffer.from(attachment).toString("base64"));
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({ status: "sent" });
});

it("sends nothing with a new token after sending was closed during the first request", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Missing stored mailbox");
  const { key } = await queueMail(admin, ctx.orgSlug, box.id);
  google.grant.beforeSend = async () => {
    await setTestMailSending(ctx, "closed");
    return new Response("{}", { status: 401 });
  };
  await work(ctx.orgId);
  expect(google.calls.sends).toHaveLength(1);
  expect(await repository.findOutboxItem(ctx.orgId, key)).toMatchObject({
    status: "failed",
    lastError: "mail_sending_closed",
  });
});

it("marks auth revocation, reconnects on the same id and never retries a lost send response", async () => {
  const google = fakeGoogle();
  const errors = vi.spyOn(console, "error");
  const warnings = vi.spyOn(console, "warn");
  const { ctx, admin } = await createTestOrganization();
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Missing stored mailbox");
  google.grant.revokeAccess = true;
  const revoked = await queueMail(admin, ctx.orgSlug, box.id);
  await work(ctx.orgId);
  expect(await repository.findMailbox(ctx.orgId, box.id)).toMatchObject({
    status: "error",
    lastError: "auth_revoked",
  });
  expect(await repository.findOutboxItem(ctx.orgId, revoked.key)).toMatchObject({
    status: "failed",
    lastError: "auth_revoked",
  });
  expect(google.calls.sends).toEqual([]);
  google.grant.revokeAccess = false;
  await connectMailbox(admin, ctx.orgSlug);
  expect(await repository.findMailbox(ctx.orgId, box.id)).toMatchObject({
    status: "connected",
    lastError: null,
  });
  google.grant.lostAnswer = true;
  const ambiguous = await queueMail(admin, ctx.orgSlug, box.id);
  const first = await work(ctx.orgId);
  expect(first.failures).toMatchObject([{ code: "delivery_unknown", retryable: false }]);
  await jobQueue.enqueue(
    { organizationId: ctx.orgId },
    {
      kind: mailSendJobDefinition.kind,
      payloadVersion: mailSendJobDefinition.version,
      idempotencyKey: randomUUID(),
      payload: { outboxId: ambiguous.key },
    },
  );
  await work(ctx.orgId);
  expect(google.calls.sends).toHaveLength(1);
  const item = await repository.findOutboxItem(ctx.orgId, ambiguous.key);
  expect(item).toMatchObject({ status: "failed", lastError: "delivery_unknown", attempts: 1 });
  const observed = JSON.stringify([first, item, errors.mock.calls, warnings.mock.calls]);
  for (const secret of [code, google.calls.verifier, refresh, access, providerBody, clientSecret])
    expect(observed).not.toContain(secret);
});

it("lets a member without the emailSettings permission open only the personal tab", async () => {
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  requestHeaders.current = member.headers;
  const page = (tab: string) =>
    EmailConfigurationTabPage({
      params: Promise.resolve({ orgSlug: ctx.orgSlug, tab }),
      searchParams: Promise.resolve({}),
    });
  const result = await page("email-settings");
  expect(result.props.children[1].props).toMatchObject({
    initialTab: "email-settings",
    personalOnly: true,
  });
  for (const tab of [
    "email-compose-settings",
    "email-sharing",
    "organization-emails",
    "custom-email-fields-preference",
  ])
    await expect(page(tab)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  const foreign = await connect(
    new Request(`${origin}${base}/mailboxes/google/connect`, {
      method: "POST",
      headers: headers(member, ctx.orgSlug, "https://foreign.example.test"),
    }),
    {},
  );
  expect(foreign.status).toBe(403);
  expect((await begin(member, ctx.orgSlug)).state).toHaveLength(43);
});

it("keeps business mail when a login account would be permanently deleted", async () => {
  fakeGoogle();
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  await connectMailbox(member, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, member.user.id);
  if (!box) throw new Error("Missing stored mailbox");
  expect(await storedCredentials(ctx, box.id)).toBe(1);
  const db = createDb(process.env.DATABASE_URL ?? "");
  try {
    const deleteUser = () =>
      db.execute(sql`DELETE FROM users WHERE id = ${member.user.id} RETURNING id`);
    await expect(deleteUser()).rejects.toMatchObject({
      cause: { constraint: "memberships_user_id_users_id_fk" },
    });

    await db.execute(sql`DELETE FROM memberships
      WHERE organization_id = ${ctx.orgId} AND user_id = ${member.user.id}`);
    await expect(deleteUser()).rejects.toMatchObject({
      cause: { constraint: "mail_mailboxes_owner_users_fkey" },
    });
  } finally {
    await closeDb(db);
  }
  expect(await repository.findMailbox(ctx.orgId, box.id)).toBeDefined();
});

it("puts workflow e-mail through the same connected mailbox and recipient guard", async () => {
  const google = fakeGoogle();
  const user = await createTestUser({ email: allowed, name: "Çözüm Ekibi" });
  const { ctx, admin } = await createTestOrganization(user);
  const other = await addAccessTestMember(ctx);
  await connectMailbox(admin, ctx.orgSlug);
  const message = {
    idempotencyKey: randomUUID(),
    module: "Leads",
    recordId: null,
    recipients: [admin.user.id],
    requestedAt: new Date().toISOString(),
    subject,
    body: text,
  };
  expect(await sendWorkflowMail(ctx, { ...message, recipients: [other.user.id] })).toBe(
    "recipient_not_allowed",
  );
  expect(await sendWorkflowMail(ctx, message)).toBe("queued");
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sends).toHaveLength(1);
  expect(google.calls.sends[0]).toContain(encodedFrom("Çözüm Ekibi", account));
});

const alias = "support@example.test";
const label = "Çözüm Ekibi";
const encodedFrom = (name: string, address: string) =>
  `From: =?UTF-8?B?${Buffer.from(name).toString("base64")}?= <${address}>\r\n`;

async function addAddress(
  ctx: Parameters<typeof withOrg>[0],
  address = alias,
  profileIds?: string[],
) {
  const result = await (await definitionPorts()).organizationAddresses.add(
    ctx,
    { address, displayName: label, profileIds },
    { idempotencyKey: randomUUID() },
  );
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function addressRequest(actor: Actor, slug: string, change?: object) {
  const request = new Request(`${origin}/api/definitions/${slug}/organization-addresses`, {
    headers: headers(actor, slug),
    ...(change ? { method: "PATCH", body: JSON.stringify(change) } : {}),
  });
  return change ? changeAddress(request, {}) : listAddresses(request, {});
}

async function verifyAddress(actor: Actor, slug: string, id: string, result = "verified") {
  const response = await addressRequest(actor, slug, { action: "verify", id });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ result });
}

async function publicSenders(actor: Actor, slug: string) {
  const response = await list(
    new Request(`${origin}${base}/mailboxes`, { headers: headers(actor, slug) }),
    {},
  );
  expect(response.status).toBe(200);
  const { sending, permission, ...senders } = await response.json();
  expect(sending).toBe("test");
  expect(Number.isNaN(Date.parse(permission))).toBe(false);
  return senders;
}

async function verifiedAddress(profileIds?: "standard") {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  const delivery = await addAccessTestMember(ctx, { profile: "administrator" });
  await connectMailbox(delivery, ctx.orgSlug);
  google.grant.aliases = [{ sendAsEmail: alias, verificationStatus: "accepted" }];
  const profiles = await listProfiles(ctx);
  const standard = profiles.find(({ kind }) => kind === "standard");
  if (!standard) throw new Error("Missing standard profile");
  const address = await addAddress(ctx, alias, profileIds ? [standard.id] : undefined);
  const [box] = await repository.mailboxesOf(ctx.orgId, delivery.user.id);
  if (!box) throw new Error("Missing delivery mailbox");
  await verifyAddress(delivery, ctx.orgSlug, address.id);
  return {
    ctx,
    admin,
    delivery,
    google,
    address,
    box,
    senderId: organizationSenderId(address.id),
    profiles,
  };
}

it("verifies a primary address without a status and only an accepted custom alias", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  const primary = await addAddress(ctx, account);
  const accepted = await addAddress(ctx, alias);
  const pending = await addAddress(ctx, "pending@example.test");
  const missing = await addAddress(ctx, "missing@example.test");
  await verifyAddress(admin, ctx.orgSlug, primary.id, "noMailbox");
  expect(
    (await addressRequest(member, ctx.orgSlug, { action: "verify", id: primary.id })).status,
  ).toBe(403);
  expect(google.calls.aliasBearers).toEqual([]);
  await connectMailbox(admin, ctx.orgSlug);
  google.grant.aliases = [
    { sendAsEmail: `  ${account.toUpperCase()}  `, isPrimary: true },
    { sendAsEmail: alias.toUpperCase(), verificationStatus: "accepted" },
    { sendAsEmail: pending.address, verificationStatus: "pending" },
  ];
  await verifyAddress(admin, ctx.orgSlug, primary.id);
  await verifyAddress(admin, ctx.orgSlug, accepted.id);
  await verifyAddress(admin, ctx.orgSlug, pending.id, "pending");
  await verifyAddress(admin, ctx.orgSlug, missing.id, "missing");
  const stored = await (await addressRequest(admin, ctx.orgSlug)).json();
  expect(stored).toEqual({
    ok: true,
    sending: { mode: "open", testAddress: null, revision: 0, serverLimited: true },
    value: expect.arrayContaining([
      { ...primary, status: "verified" },
      { ...accepted, status: "verified" },
      { ...pending, status: "unverified" },
      { ...missing, status: "unverified" },
    ]),
    senderSettings: { defaultAddressId: null, canChoose: true },
  });
  expect(stored.value).toHaveLength(4);
  expect(google.calls.aliasBearers).toEqual(Array.from({ length: 4 }, () => `Bearer ${access}`));
});

it("uses the delivery grant while a disconnected writer owns the private Sent mail and reply", async () => {
  const { ctx, delivery, google, address, box, senderId } = await verifiedAddress();
  const writer = await addAccessTestMember(ctx);
  expect(await repository.mailboxesOf(ctx.orgId, writer.user.id)).toEqual([]);
  expect(await publicSenders(writer, ctx.orgSlug)).toEqual({
    data: [{ id: senderId, address: alias, name: label }],
    selection: { canChoose: true, defaultId: null, defaultUnavailable: false },
  });
  const other = await addAccessTestMember(ctx);
  google.grant.address = "other@example.test";
  google.grant.access = "other-access";
  google.grant.refresh = "other-refresh";
  await connectMailbox(other, ctx.orgSlug);
  const forged = await submit(writer, ctx.orgSlug, senderId, { bcc: "other@example.test" });
  expect(forged.response.status).toBe(409);
  const item = await queueMail(writer, ctx.orgSlug, senderId, {
    from: { name: "Forged <other@example.test>", address: "other@example.test" },
  });
  const [writerBox] = await repository.mailboxesOf(ctx.orgId, writer.user.id);
  expect(writerBox).toMatchObject({ status: "disconnected", credentialRef: null });
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sendBearers).toEqual([`Bearer ${access}`]);
  expect(google.calls.sends[0]).toContain(encodedFrom(label, alias));
  expect(google.calls.sends[0]).not.toContain("other@example.test");
  const sent = await listMailConversations(writer.ctx, "sent");
  expect(sent).toMatchObject({
    connected: false,
    data: [
      {
        replySenderId: organizationSenderId(address.id),
        messages: [
          { from: { name: label, address: alias }, folder: "sent", body: "", needsContent: true },
        ],
      },
    ],
  });
  expect(await listMailConversations(delivery.ctx, "sent")).toMatchObject({ data: [] });
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "sent",
    mailboxId: writerBox?.id,
  });
  const original = sent.data[0]?.messages[0]?.id;
  if (!original) throw new Error("Expected the writer's Sent message");
  expect((await readMailContent(writer.ctx, original)).body).toBe(text);
  const reply = await queueMail(writer, ctx.orgSlug, senderId, {
    replyToMessageId: original,
    subject: `Re: ${subject}`,
  });
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sends[1]).toContain(encodedFrom(label, alias));
  const messageId = (await repository.findMessage(ctx.orgId, original))?.messageIdHeader;
  expect(messageId).toBeTruthy();
  const replyMime = google.calls.sends[1]?.replace(/\r\n[ \t]+/g, " ");
  expect(replyMime).toContain(`In-Reply-To: ${messageId}\r\n`);
  expect(replyMime).toContain(`References: ${messageId}\r\n`);
  expect(await repository.findOutboxItem(ctx.orgId, reply.key)).toMatchObject({ status: "sent" });
  expect(await repository.findMailbox(ctx.orgId, box.id)).toMatchObject({
    ownerUserId: delivery.user.id,
  });
});

it("keeps organization address selection and verification inside the current tenant", async () => {
  const { ctx, admin, delivery, google, address, box, senderId } = await verifiedAddress();
  const foreign = await createTestOrganization(delivery);
  google.grant.address = "secondary@example.test";
  await connectMailbox(delivery, foreign.ctx.orgSlug);
  expect((await publicSenders(delivery, foreign.ctx.orgSlug)).data).not.toContainEqual(
    expect.objectContaining({ id: senderId }),
  );
  expect(
    (await addressRequest(delivery, foreign.ctx.orgSlug, { action: "verify", id: address.id }))
      .status,
  ).toBe(404);
  expect((await submit(delivery, foreign.ctx.orgSlug, senderId)).response.status).toBe(404);
  expect((await submit(delivery, foreign.ctx.orgSlug, box.id)).response.status).toBe(404);
  const foreignAddress = await addAddress(foreign.ctx);
  expect(
    (await addressRequest(admin, ctx.orgSlug, { action: "delete", id: foreignAddress.id })).status,
  ).toBe(404);
  await expect(
    withOrg(foreign.ctx, (tx) =>
      tx.execute(sql`
    UPDATE organization_email_addresses SET delivery_mailbox_id = ${box.id},
      verified_mailbox_address = ${account}
    WHERE organization_id = ${foreign.ctx.orgId} AND id = ${foreignAddress.id}`),
    ),
  ).rejects.toThrow();
});

it("refuses disallowed profiles and rechecks the writer's profile before sending", async () => {
  const { ctx, admin, google, senderId, profiles } = await verifiedAddress("standard");
  const writer = await addAccessTestMember(ctx);
  expect(await publicSenders(admin, ctx.orgSlug)).toEqual({ data: [] });
  expect((await submit(admin, ctx.orgSlug, senderId)).response.status).toBe(404);
  const item = await queueMail(writer, ctx.orgSlug, senderId);
  const administrator = profiles.find(({ kind }) => kind === "administrator");
  if (!administrator) throw new Error("Missing administrator profile");
  google.grant.beforeRefresh = async () => {
    await setMemberAccess(ctx, { userId: writer.user.id, profileId: administrator.id });
  };
  await work(ctx.orgId);
  expect(google.calls.sends).toEqual([]);
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "failed",
    lastError: "organization_sender_forbidden",
  });
});

it("deleting the sender fails waiting mail and never falls back to the writer's connected mailbox", async () => {
  const { ctx, admin, google, address, senderId } = await verifiedAddress();
  google.grant.address = "writer@example.test";
  await connectMailbox(admin, ctx.orgSlug);
  const item = await queueMail(admin, ctx.orgSlug, senderId);
  const response = await addressRequest(admin, ctx.orgSlug, { action: "delete", id: address.id });
  expect(await response.json()).toEqual({ result: "deleted" });
  expect(await listMailConversations(ctx, "scheduled")).toMatchObject({
    data: [{ id: item.id, state: "organization_sender_deleted" }],
  });
  await work(ctx.orgId);
  expect(google.calls.sends).toEqual([]);
});

it("invalidates delivery on disconnect, account change and removal, and restores it on same-account reconnect", async () => {
  const { ctx, admin, delivery, google, address, box, senderId } = await verifiedAddress();
  const status = async (expected: "verified" | "unverified") => {
    expect(await (await addressRequest(admin, ctx.orgSlug)).json()).toMatchObject({
      ok: true,
      value: [{ id: address.id, status: expected }],
    });
  };
  const disconnected = await queueMail(admin, ctx.orgSlug, senderId);
  expect((await disconnectAs(delivery, ctx.orgSlug, box.id)).status).toBe(204);
  await status("unverified");
  expect(await repository.findOutboxItem(ctx.orgId, disconnected.key)).toMatchObject({
    status: "failed",
    lastError: "mailbox_disconnected",
  });
  await connectMailbox(delivery, ctx.orgSlug);
  await status("verified");
  const changed = await queueMail(admin, ctx.orgSlug, senderId);
  google.grant.address = "other@example.test";
  await connectMailbox(delivery, ctx.orgSlug);
  await status("unverified");
  expect(await publicSenders(admin, ctx.orgSlug)).toEqual({ data: [] });
  expect(await repository.findOutboxItem(ctx.orgId, changed.key)).toMatchObject({
    status: "failed",
    lastError: "mailbox_disconnected",
  });
  google.grant.address = account;
  await connectMailbox(delivery, ctx.orgSlug);
  await status("verified");
  const removed = await queueMail(admin, ctx.orgSlug, senderId);
  await removeMember(ctx, { userId: delivery.user.id });
  expect(await repository.findMailbox(ctx.orgId, box.id)).toBeUndefined();
  await status("unverified");
  expect((await submit(admin, ctx.orgSlug, senderId)).response.status).toBe(404);
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, removed.key)).toMatchObject({
    status: "failed",
    lastError: "mailbox_disconnected",
  });
  expect(google.calls.sends).toEqual([]);
});

it("marks an expired grant on the delivery mailbox and leaves the writer's mailbox alone", async () => {
  const { ctx, admin, google, box, senderId } = await verifiedAddress();
  const item = await queueMail(admin, ctx.orgSlug, senderId);
  const [writer] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!writer) throw new Error("Missing writer mailbox");
  google.grant.revokeAccess = true;
  await work(ctx.orgId);
  expect(await repository.findMailbox(ctx.orgId, box.id)).toMatchObject({
    status: "error",
    lastError: "auth_revoked",
  });
  expect(await repository.findMailbox(ctx.orgId, writer.id)).toMatchObject({
    status: "disconnected",
    lastError: null,
  });
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "failed",
    lastError: "mailbox_disconnected",
  });
  expect(google.calls.sends).toEqual([]);
});

it("delivers mass email through an organization sender and the existing recipient guard", async () => {
  const { ctx, admin, google, address, senderId } = await verifiedAddress();
  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, false)).status).toBe(200);
  const records = getRecordService(ctx);
  const lead = await records.create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    Email: allowed,
  });
  const denied = await records.create("Leads", {
    Last_Name: "Other",
    Company: "Example",
    Email: "other@example.test",
  });
  const template = await getTemplateStore(ctx).create({
    module: "Leads",
    name: "Example",
    subject,
    bodyHtml: "<p>Example</p>",
    status: "active",
    folderId: null,
  });
  const audience = { ids: [lead.id, denied.id] };
  expect(await previewAudience(ctx, "Leads", audience)).toMatchObject({
    ready: 1,
    skipped: { test_only: 1 },
    senders: [{ mailboxId: senderId, address: alias, name: label }],
  });
  await expect(
    createMassMail(ctx, "Leads", { audience, templateId: template.id, mailboxId: "forged" }),
  ).rejects.toMatchObject({ code: "sender_choice_disabled" });
  const { id } = await createMassMail(ctx, "Leads", {
    audience,
    templateId: template.id,
    mailboxId: senderId,
  });
  await runAppJobs(ctx, { replace: [handler] });
  const receiving = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT status FROM jobs
      WHERE organization_id = ${ctx.orgId} AND kind = 'mail_sync'`),
  );
  expect(receiving.rows).toEqual([{ status: "queued" }]);
  expect(await getMassMail(ctx, id)).toMatchObject({ counts: { sent: 1, skipped: 1 } });
  expect(google.calls.sends).toHaveLength(1);
  expect(google.calls.sends[0]).toContain(encodedFrom(label, alias));
  expect(google.calls.sendBearers).toEqual([`Bearer ${access}`]);
});

it("names scheduled mail whose automatic caller supplies a bare address", async () => {
  const google = fakeGoogle();
  const user = await createTestUser({ name: label });
  const { ctx, admin } = await createTestOrganization(user);
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Missing mailbox");
  const item = await createMailOutbox(ctx, { ...mailState, ...mailProvider }).compose({
    idempotencyKey: randomUUID(),
    mailboxId: box.id,
    from: { address: "forged@example.test" },
    to: [{ address: allowed }],
    subject,
    summary: text,
    scheduledAt: new Date(Date.now() - 1000).toISOString(),
  });
  expect((await repository.findMessage(ctx.orgId, item.messageId))?.from).toEqual([
    { name: label, address: account },
  ]);
  await work(ctx.orgId);
  expect(google.calls.sends[0]).toContain(encodedFrom(label, account));
});

it("uses the mailbox owner's display name for a sticky note and an activity reminder", async () => {
  const google = fakeGoogle();
  const user = await createTestUser({ name: label });
  vi.stubEnv("MAIL_TEST_RECIPIENT", user.user.email);
  const { ctx, admin } = await createTestOrganization(user);
  await connectMailbox(admin, ctx.orgSlug);

  const note = await stickyNotes.create(ctx, {
    color: "yellow",
    x: 0,
    y: 0,
    width: 240,
    height: 180,
  });
  const due = new Date(Date.now() + 60_000);
  await stickyNotes.change(ctx, note.id, {
    body: "<p>Reminder</p>",
    revision: note.revision,
    remindAt: due.toISOString(),
  });
  expect(
    await stickyNotes.remind(ctx.orgId, note.id, String(Math.floor(due.getTime() / 1000))),
  ).toBe(true);

  const task = await getRecordService(ctx).create("Tasks", {
    Subject: "Reminder",
    Owner: ctx.userId,
    Status: "Not Started",
  });
  const send = outboxReminderMail({
    ...mailState,
    ...mailProvider,
    canReadRecord: () => false,
    recordAddressLookup: { findByAddress: async () => [] },
  });
  expect(
    await send(ctx, {
      module: "Tasks",
      record: task,
      to: [{ userId: ctx.userId, address: user.user.email }],
      idempotencyKey: randomUUID(),
      requestedAt: new Date().toISOString(),
    }),
  ).toBe("queued");

  await runAppJobs(ctx, { replace: [handler] });
  expect(google.calls.sends).toHaveLength(2);
  for (const raw of google.calls.sends) expect(raw).toContain(encodedFrom(label, account));
});

async function setSenderPolicy(
  actor: Actor,
  slug: string,
  defaultAddressId: string | null,
  canChoose: boolean,
) {
  return addressRequest(actor, slug, { action: "sender_policy", defaultAddressId, canChoose });
}

async function anotherPersonalMailbox(
  google: ReturnType<typeof fakeGoogle>,
  actor: Actor,
  slug: string,
) {
  google.grant.address = "personal@example.test";
  google.grant.access = "personal-access";
  google.grant.refresh = "personal-refresh";
  await connectMailbox(actor, slug);
  const { data } = await publicSenders(actor, slug);
  const personal = data.find(
    ({ address }: { address: string }) => address === google.grant.address,
  );
  if (!personal) throw new Error("Missing personal sender");
  return personal as { id: string; address: string };
}

it("publishes only effective sender choices to members and audits authorized changes", async () => {
  const { ctx, admin, google, address, senderId } = await verifiedAddress("standard");
  const writer = await addAccessTestMember(ctx);
  const personal = await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  expect((await addressRequest(writer, ctx.orgSlug)).status).toBe(403);
  expect((await setSenderPolicy(writer, ctx.orgSlug, address.id, false)).status).toBe(403);
  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, false)).status).toBe(200);
  expect(await publicSenders(writer, ctx.orgSlug)).toEqual({
    data: [{ id: senderId, address: alias, name: label }],
    selection: { canChoose: false, defaultId: senderId, defaultUnavailable: false },
  });
  expect(await publicSenders(admin, ctx.orgSlug)).toMatchObject({
    data: [{ id: personal.id, address: personal.address }],
    selection: { canChoose: false, defaultId: personal.id, defaultUnavailable: false },
  });
  expect((await submit(admin, ctx.orgSlug, senderId)).response.status).toBe(403);
  expect(
    (await submit(admin, ctx.orgSlug, senderId, { internalSender: true })).response.status,
  ).toBe(400);
  const item = await queueMail(writer, ctx.orgSlug, senderId, { mailboxId: undefined });
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "sent",
    organizationAddressId: address.id,
  });
  expect(google.calls.sends[0]).toContain(encodedFrom(label, alias));
  const audit = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT action FROM audit_log WHERE organization_id = ${ctx.orgId}
      AND area = 'organization_mail_senders'`),
  );
  expect(audit.rows).toEqual([{ action: "updated" }]);
});

it("blocks deleting the default and never silently falls back when the default grant is disconnected", async () => {
  const { ctx, admin, delivery, google, address, box, senderId } = await verifiedAddress();
  const personal = await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  const other = await createTestOrganization(admin);
  expect((await setSenderPolicy(admin, other.ctx.orgSlug, address.id, false)).status).toBe(400);
  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, false)).status).toBe(200);
  expect(
    (await addressRequest(admin, ctx.orgSlug, { action: "delete", id: address.id })).status,
  ).toBe(400);
  expect((await disconnectAs(delivery, ctx.orgSlug, box.id)).status).toBe(204);
  expect(await publicSenders(admin, ctx.orgSlug)).toEqual({
    data: [],
    selection: { canChoose: false, defaultId: null, defaultUnavailable: true },
  });
  const blocked = await submit(admin, ctx.orgSlug, senderId, { mailboxId: undefined });
  expect(blocked.response.status).toBe(409);
  expect((await blocked.response.json()).code).toBe("default_sender_unavailable");
  expect((await submit(admin, ctx.orgSlug, personal.id)).response.status).toBe(403);

  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, true)).status).toBe(200);
  const manual = await queueMail(admin, ctx.orgSlug, personal.id);
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, manual.key)).toMatchObject({ status: "sent" });
  expect(google.calls.sendBearers).toEqual(["Bearer personal-access"]);
  expect((await setSenderPolicy(admin, ctx.orgSlug, null, false)).status).toBe(200);
  expect(
    (await addressRequest(admin, ctx.orgSlug, { action: "delete", id: address.id })).status,
  ).toBe(200);
});

it("keeps a scheduled sender after a default change and refuses a queued override once locked", async () => {
  const { ctx, admin, google, address, senderId } = await verifiedAddress();
  await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  const scheduledAt = new Date(Date.now() - 1000).toISOString();

  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, true)).status).toBe(200);
  const kept = await queueMail(admin, ctx.orgSlug, senderId, { scheduledAt });
  expect((await setSenderPolicy(admin, ctx.orgSlug, null, true)).status).toBe(200);
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, kept.key)).toMatchObject({
    status: "sent",
    organizationAddressId: address.id,
  });
  expect(google.calls.sendBearers).toEqual([`Bearer ${access}`]);

  const refused = await queueMail(admin, ctx.orgSlug, senderId, { scheduledAt });
  expect((await setSenderPolicy(admin, ctx.orgSlug, null, false)).status).toBe(200);
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, refused.key)).toMatchObject({
    status: "failed",
    organizationAddressId: address.id,
    lastError: "sender_choice_disabled",
  });
  expect(await listMailConversations(ctx, "scheduled")).toMatchObject({
    data: [{ id: refused.id, state: "sender_choice_disabled" }],
  });
  expect(google.calls.sendBearers).toEqual([`Bearer ${access}`]);
});

it("uses the policy for automated customer mail while staff activity reminders keep the personal mailbox", async () => {
  const { ctx, admin, google, address } = await verifiedAddress();
  const personal = await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  vi.stubEnv("MAIL_TEST_RECIPIENT", admin.user.email);
  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, false)).status).toBe(200);

  const workflow = randomUUID();
  expect(
    await sendWorkflowMail(ctx, {
      idempotencyKey: workflow,
      module: "Leads",
      recordId: null,
      requestedAt: new Date().toISOString(),
      recipients: [ctx.userId],
      subject,
      body: text,
    }),
  ).toBe("queued");
  const templated = randomUUID();
  const lead = await getRecordService(ctx).create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    Email: admin.user.email,
  });
  const template = await getTemplateStore(ctx).create({
    module: "Leads",
    name: "Example",
    subject: "Configured sequence",
    bodyHtml: "<p>Configured content</p>",
    status: "active",
    folderId: null,
  });
  const outbox = createMailOutbox(ctx, automationOutbox);
  expect(
    await outbox.composeAutomation(
      {
        idempotencyKey: templated,
        subject: "Unused",
        to: [{ address: admin.user.email }],
      },
      { module: "Leads", id: lead.id },
      template.id,
    ),
  ).toBe(true);
  const reminder = randomUUID();
  const record = await getRecordService(ctx).create("Tasks", {
    Subject: "Reminder",
    Owner: ctx.userId,
    Status: "Not Started",
  });
  const remind = outboxReminderMail({
    ...mailState,
    ...mailProvider,
    canReadRecord: () => false,
    recordAddressLookup: { findByAddress: async () => [] },
  });
  expect(
    await remind(ctx, {
      module: "Tasks",
      record,
      to: [{ userId: ctx.userId, address: admin.user.email }],
      idempotencyKey: reminder,
      requestedAt: new Date().toISOString(),
    }),
  ).toBe("queued");
  await runAppJobs(ctx, { replace: [handler] });
  expect(await repository.findOutboxItem(ctx.orgId, workflow)).toMatchObject({
    status: "sent",
    organizationAddressId: address.id,
  });
  expect(await repository.findOutboxItem(ctx.orgId, reminder)).toMatchObject({
    status: "sent",
    mailboxId: personal.id,
    internalSender: true,
  });
  expect(await repository.findOutboxItem(ctx.orgId, templated)).toMatchObject({
    status: "sent",
    organizationAddressId: address.id,
  });
  expect(
    google.calls.sends.find((mime) => mime.includes("Subject: Configured sequence")),
  ).toContain(Buffer.from("Configured content").toString("base64"));
  expect([...google.calls.sendBearers].sort()).toEqual(
    [`Bearer ${access}`, `Bearer ${access}`, "Bearer personal-access"].sort(),
  );
  for (const [index, bearer] of google.calls.sendBearers.entries()) {
    const from =
      bearer === "Bearer personal-access"
        ? `From: ${admin.user.name} <${personal.address}>\r\n`
        : encodedFrom(label, alias);
    expect(google.calls.sends[index]).toContain(from);
  }
});

it("rechecks a sender lock that changes while delivery is being prepared", async () => {
  const { ctx, admin, google, senderId } = await verifiedAddress();
  await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  const written = await queueMail(admin, ctx.orgSlug, senderId);
  google.grant.beforeRefresh = async () => {
    expect((await setSenderPolicy(admin, ctx.orgSlug, null, false)).status).toBe(200);
  };
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, written.key)).toMatchObject({
    status: "failed",
    lastError: "sender_choice_disabled",
  });
  expect(google.calls.sends).toEqual([]);
});

it("does not submit a message when sending is closed while its delivery is being prepared", async () => {
  const { ctx, admin, google, senderId } = await verifiedAddress();
  const written = await queueMail(admin, ctx.orgSlug, senderId);
  google.grant.beforeRefresh = async () => {
    await setTestMailSending(ctx, "closed");
  };
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, written.key)).toMatchObject({
    status: "failed",
    lastError: "mail_sending_closed",
  });
  expect(google.calls.sends).toEqual([]);
});

it("prefers a permitted personal reply sender and uses the default for a new send", async () => {
  const { ctx, admin, google, address } = await verifiedAddress();
  const personal = await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  const original = await queueMail(admin, ctx.orgSlug, personal.id);
  await work(ctx.orgId);
  const replyToMessageId = `${original.key}-sent`;
  expect((await setSenderPolicy(admin, ctx.orgSlug, address.id, true)).status).toBe(200);
  const reply = await queueMail(admin, ctx.orgSlug, personal.id, {
    mailboxId: undefined,
    replyToMessageId,
  });
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, reply.key)).toMatchObject({
    status: "sent",
    mailboxId: personal.id,
  });
  const forwarded = await queueMail(admin, ctx.orgSlug, personal.id, {
    mailboxId: undefined,
    subject: `Fwd: ${subject}`,
  });
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, forwarded.key)).toMatchObject({
    status: "sent",
    organizationAddressId: address.id,
  });
  expect(google.calls.sendBearers).toEqual([
    "Bearer personal-access",
    "Bearer personal-access",
    `Bearer ${access}`,
  ]);
});

it("refuses a queued personal sender when its mailbox is now connected to another address", async () => {
  const google = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Missing personal mailbox");
  const item = await queueMail(admin, ctx.orgSlug, box.id);
  await anotherPersonalMailbox(google, admin, ctx.orgSlug);
  await work(ctx.orgId);
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    status: "failed",
    lastError: "sender_address_changed",
  });
  expect(google.calls.sends).toEqual([]);
});

const inboundMail = (
  id: string,
  options: Partial<GmailMessage> = {},
  extra: Record<string, string> = {},
): GmailMessage => ({
  id,
  threadId: `thread-${id}`,
  labelIds: ["INBOX", "UNREAD"],
  internalDate: String(Date.now() + 100),
  payload: {
    headers: Object.entries({
      From: allowed,
      To: account,
      Subject: `Message ${id}`,
      "Message-ID": `<${id}@example.test>`,
      ...extra,
    }).map(([name, value]) => ({ name, value })),
    parts: [
      {
        mimeType: "text/html",
        body: {
          size: 90,
          data: Buffer.from(
            '<b>Text</b><script>bad()</script><img src="https://example.test/pixel">',
          ).toString("base64url"),
        },
      },
      {
        mimeType: "application/pdf",
        filename: "Small.pdf",
        body: { size: 9, attachmentId: "small" },
      },
      {
        mimeType: "application/pdf",
        filename: "Large.pdf",
        body: { size: 21 * 1024 ** 2, attachmentId: "large" },
      },
    ],
  },
  ...options,
});

const readProgress = async (ctx: Parameters<typeof withOrg>[0]) =>
  withOrg(
    ctx,
    async (tx) =>
      (
        await tx.execute(sql`
    SELECT receive_progress, receive_skipped, receive_retry_at, receive_account, receive_enabled, status
    FROM mail_mailboxes WHERE organization_id = ${ctx.orgId} AND owner_user_id = ${ctx.userId}`)
      ).rows[0],
  );

async function receivePiece(
  ctx: Parameters<typeof withOrg>[0],
  workerId = "receive-test",
  mailboxId?: string,
) {
  const claims = await mailReceiveQueue.claim({
    workerId,
    leaseMs: 60000,
    limit: 100,
    maxRunningPerOrganization: 100,
  });
  const owned = claims.find(
    (job) =>
      job.organizationId === ctx.orgId && (!mailboxId || job.payload.mailboxId === mailboxId),
  );
  for (const other of claims) {
    if (other !== owned) await mailReceiveQueue.continueAt(fence(other), other.runAt);
  }
  if (!owned) throw new Error("Expected a queued receive piece");
  const handler = googleReceiveHandler();
  if (!handler) throw new Error("Expected a configured receive handler");
  const context: HandlerContext = {
    organizationId: owned.organizationId,
    job: owned,
    fence: fence(owned),
    signal: new AbortController().signal,
    checkpoint: async () => {},
  };
  const next = await handler.run(context);
  if (next) await mailReceiveQueue.continueAt(context.fence, next.runAt);
  else await mailReceiveQueue.succeed(context.fence);
  return next;
}

async function releaseProviderQuota(address: string) {
  const db = createDb(process.env.DATABASE_URL ?? "");
  try {
    await db.execute(sql`DELETE FROM mail_google_read_quota
      WHERE mailbox_key = sha256(convert_to(${address}, 'UTF8'))`);
  } finally {
    await closeDb(db);
  }
}

async function makeReceiveDue(ctx: Parameters<typeof withOrg>[0]) {
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`UPDATE mail_mailboxes SET receive_retry_at = NULL
      WHERE organization_id = ${ctx.orgId}`);
    await tx.execute(sql`UPDATE jobs SET run_at = now() - interval '1 second'
      WHERE organization_id = ${ctx.orgId} AND kind = 'mail_sync' AND status = 'queued'`);
  });
}

it("defers an organization Sent copy while sending and later recognizes both identifiers", async () => {
  const { ctx, delivery, google, address, box, senderId } = await verifiedAddress();
  const writer = await addAccessTestMember(ctx);
  const item = await queueMail(writer, ctx.orgSlug, senderId);
  const draft = await repository.findMessage(ctx.orgId, item.id);
  if (!draft?.messageIdHeader) throw new Error("Expected the outgoing Message-ID");
  const messageId = draft.messageIdHeader;
  const sentCopy = (id: string, header: string) =>
    inboundMail(id, { labelIds: ["SENT"] }, { From: alias, To: allowed, "Message-ID": header });
  google.inbound.messages.set("accepted-message", sentCopy("accepted-message", messageId));
  let deferredUntil = 0;
  google.grant.beforeSend = async () => {
    const next = await receivePiece(delivery.ctx, "in-flight-receive", box.id);
    deferredUntil = next?.runAt ?? 0;
    expect((await listMailConversations(delivery.ctx, "sent")).data).toEqual([]);
  };
  const started = Date.now();
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(deferredUntil).toBeGreaterThanOrEqual(started + 5000);

  google.inbound.messages.set(
    "accepted-message",
    sentCopy("accepted-message", "<provider-replaced@example.test>"),
  );
  google.inbound.messages.set("same-header", sentCopy("same-header", messageId));
  await makeReceiveDue(ctx);
  await receivePiece(delivery.ctx, "retry-receive", box.id);
  await makeReceiveDue(ctx);
  google.inbound.head = "101";
  google.inbound.history = ["same-header"];
  await receivePiece(delivery.ctx, "history-receive", box.id);
  expect(google.calls.full).toContain("same-header");
  expect((await listMailConversations(delivery.ctx, "sent")).data).toEqual([]);
  const sent = await listMailConversations(writer.ctx, "sent");
  expect(sent.data.flatMap(({ messages }) => messages)).toMatchObject([
    { id: `${item.key}-sent`, folder: "sent", from: { address: alias, name: label }, body: "" },
  ]);
  expect(await repository.findMessage(ctx.orgId, `${item.key}-sent`)).toMatchObject({
    folder: "sent",
    organizationAddressId: address.id,
    messageIdHeader: messageId,
  });
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({
    deliveryMailboxId: box.id,
  });
});

it("keeps a cross-mailbox reply on the writer's conversation without sending a Gmail thread id", async () => {
  const { ctx, delivery, google, senderId } = await verifiedAddress();
  const writer = await addAccessTestMember(ctx);
  google.grant.address = "writer@example.test";
  google.grant.access = "writer-access";
  google.grant.refresh = "writer-refresh";
  await connectMailbox(writer, ctx.orgSlug);
  const [writerBox] = await repository.mailboxesOf(ctx.orgId, writer.user.id);
  if (!writerBox) throw new Error("Expected the writer mailbox");
  google.inbound.messages.set("parent", inboundMail("parent", { threadId: "writer-thread" }));
  await receivePiece(writer.ctx, "writer-receive", writerBox.id);
  const parent = (await listMailConversations(writer.ctx, "inbox")).data[0]?.messages[0];
  if (!parent) throw new Error("Expected the reply parent");
  const forbidden = await submit(delivery, ctx.orgSlug, senderId, { replyToMessageId: parent.id });
  expect(forbidden.response.status).toBe(404);
  google.grant.sentThreadId = "delivery-thread";
  const item = await queueMail(writer, ctx.orgSlug, senderId, { replyToMessageId: parent.id });
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sendBearers).toEqual([`Bearer ${access}`]);
  expect(google.calls.threads).toEqual([undefined]);
  expect(google.calls.sends[0]).toContain("In-Reply-To: <parent@example.test>");
  expect(google.calls.sends[0]).toContain("References: <parent@example.test>");
  const original = await repository.findMessage(ctx.orgId, parent.id);
  const sent = await repository.findMessage(ctx.orgId, `${item.key}-sent`);
  expect(original?.threadId).toBeTruthy();
  expect(sent?.threadId).toBe(original?.threadId);
  const threads = await withOrg(writer.ctx, (tx) =>
    tx.execute(sql`
    SELECT provider_thread_key FROM mail_threads
    WHERE organization_id = ${ctx.orgId} AND mailbox_id = ${writerBox.id}
  `),
  );
  expect(threads.rows).toEqual([{ provider_thread_key: expect.stringMatching(/:writer-thread$/) }]);
});

it("omits verified organization addresses from links even when records are written later", async () => {
  await usePersistentRecords();
  const { ctx, delivery, google, box } = await verifiedAddress();
  google.inbound.messages.set("addressed", inboundMail("addressed", {}, { To: alias }));
  await receivePiece(delivery.ctx, "address-links", box.id);
  const message = (await listMailConversations(delivery.ctx, "inbox")).data[0]?.messages[0];
  if (!message) throw new Error("Expected the received message");
  const records = getRecordService(delivery.ctx);
  const own = await records.create("Leads", {
    Last_Name: "Alias",
    Company: "Example",
    Email: alias,
  });
  const contact = await records.create("Leads", {
    Last_Name: "External",
    Company: "Example",
    Email: allowed,
  });
  expect((await repository.links(ctx.orgId, [message.id])).map(({ recordId }) => recordId)).toEqual(
    [contact.id],
  );
  expect(
    (await listMailConversations(delivery.ctx, { module: "Leads", recordId: own.id })).data,
  ).toEqual([]);
});

it("keeps erased messages away when Gmail history replays them", async () => {
  await usePersistentRecords();
  const { ctx, admin } = await createTestOrganization();
  const { calls, grant, inbound } = fakeGoogle();
  grant.address = "erase-mail@example.test";
  const { revision: _revision, ...defaults } = NO_COMPLIANCE;
  await saveComplianceSettings(
    ctx,
    { ...defaults, enabled: true, modules: ["Leads"] },
    (await complianceSettings(ctx)).revision,
  );
  const person = await getRecordService(ctx).create("Leads", {
    Last_Name: "Erased",
    Company: "Example",
    Email: allowed,
  });
  inbound.messages.set("erased", inboundMail("erased"));
  await connectMailbox(admin, ctx.orgSlug);
  await receivePiece(ctx);
  expect((await listMailConversations(ctx, "inbox")).data).toHaveLength(1);
  await expect(
    erasePerson(ctx, blobs, "Leads", person.id, { block: false, expected: 1 }),
  ).resolves.toMatchObject({ records: 1 });
  const skips = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT message_key FROM mail_receive_skips WHERE organization_id = ${ctx.orgId}
  `),
  );
  expect(skips.rows).toEqual([{ message_key: "erased" }]);
  inbound.head = "101";
  inbound.history = ["erased"];
  await makeReceiveDue(ctx);
  await receivePiece(ctx);
  expect((await listMailConversations(ctx, "inbox")).data).toEqual([]);
  expect(calls.full.filter((id) => id === "erased")).toHaveLength(1);
});

it.each([
  ["", false],
  [" although the mark no longer tells the address", true],
])(
  "keeps erased messages away after the mailbox was connected to another address and back%s",
  async (_, unknown) => {
    await usePersistentRecords();
    const { ctx, admin } = await createTestOrganization();
    const { calls, grant, inbound } = fakeGoogle();
    const { revision: _revision, ...defaults } = NO_COMPLIANCE;
    await saveComplianceSettings(
      ctx,
      { ...defaults, enabled: true, modules: ["Leads"] },
      (await complianceSettings(ctx)).revision,
    );
    const person = await getRecordService(ctx).create("Leads", {
      ...{ Last_Name: "Erased", Company: "Example", Email: allowed },
    });
    const messagesOf = async () =>
      (
        await withOrg(ctx, (tx) =>
          tx.execute(sql`SELECT gmail_message_id FROM mail_messages
          WHERE organization_id = ${ctx.orgId} ORDER BY 1`),
        )
      ).rows.map((row) => row.gmail_message_id);
    inbound.messages.set("erased", inboundMail("erased"));
    grant.address = "Switch-one@example.test";
    await connectMailbox(admin, ctx.orgSlug);
    await receivePiece(ctx);
    expect(await messagesOf()).toEqual(["erased"]);
    await erasePerson(ctx, blobs, "Leads", person.id, { block: false, expected: 1 });
    expect(await messagesOf()).toEqual([]);
    if (unknown)
      await withOrg(ctx, (tx) =>
        tx.execute(sql`UPDATE mail_receive_skips SET mailbox_address = NULL
        WHERE organization_id = ${ctx.orgId}`),
      );

    inbound.messages.clear();
    grant.address = "switch-two@example.test";
    await connectMailbox(admin, ctx.orgSlug);
    await receivePiece(ctx);

    inbound.messages.set("erased", inboundMail("erased"));
    inbound.messages.set("later", inboundMail("later"));
    grant.address = "switch-one@example.test";
    await connectMailbox(admin, ctx.orgSlug);
    await receivePiece(ctx);
    expect(await messagesOf()).toEqual(["later"]);
    expect(calls.full.filter((id) => id === "erased")).toHaveLength(1);
  },
);

it("keeps erased messages away from a member who left and came back", async () => {
  await usePersistentRecords();
  const { ctx } = await createTestOrganization();
  const { calls, grant, inbound } = fakeGoogle();
  const { revision: _revision, ...defaults } = NO_COMPLIANCE;
  await saveComplianceSettings(
    ctx,
    { ...defaults, enabled: true, modules: ["Leads"] },
    (await complianceSettings(ctx)).revision,
  );
  const person = await getRecordService(ctx).create("Leads", {
    ...{ Last_Name: "Erased", Company: "Example", Email: allowed },
  });
  const messagesOf = async () =>
    (
      await withOrg(ctx, (tx) =>
        tx.execute(sql`SELECT gmail_message_id FROM mail_messages
          WHERE organization_id = ${ctx.orgId} ORDER BY 1`),
      )
    ).rows.map((row) => row.gmail_message_id);
  const member = await addAccessTestMember(ctx);
  grant.address = "came-back@example.test";
  inbound.messages.set("erased", inboundMail("erased"));
  await connectMailbox(member, ctx.orgSlug);
  await receivePiece(member.ctx);
  expect(await messagesOf()).toEqual(["erased"]);
  await erasePerson(ctx, blobs, "Leads", person.id, { block: false, expected: 1 });

  await removeMember(ctx, { userId: member.user.id });
  const { token } = await createInvitation(ctx, { email: member.user.email, role: "member" });
  await acceptInvitation(member.user, { token });
  inbound.messages.set("later", inboundMail("later"));
  await connectMailbox(member, ctx.orgSlug);
  await receivePiece(member.ctx);
  await receivePiece(member.ctx);
  expect(await messagesOf()).toEqual(["later"]);
  expect(calls.full.filter((id) => id === "erased")).toHaveLength(1);
});

it("resumes a first window after restart, catches arrivals, skips corrupt mail and replays a history reset", async () => {
  const { calls, inbound, grant } = fakeGoogle();
  const { ctx, admin } = await createTestOrganization();
  grant.address = "window@example.test";
  for (let i = 15; i > 0; i--) inbound.messages.set(String(i), inboundMail(String(i)));
  inbound.messages.set("broken", { ...inboundMail("broken"), payload: undefined });
  await connectMailbox(admin, ctx.orgSlug);
  expect((await readProgress(ctx))?.receive_enabled).toBe(true);
  expect(await shouldRunReceivingWorker()).toBe(true);
  await receivePiece(ctx);
  expect(calls.full).toEqual(["15", "14", "13", "12", "11", "10", "9", "8"]);
  expect(calls.minimal).toEqual([]);
  expect((await readProgress(ctx))?.receive_progress).toMatchObject({
    cursor: "100",
    ids: ["7", "6", "5", "4"],
  });
  // Rebuild the connector and worker identity between the pieces. Arrivals are in history.
  inbound.messages.set("arrived", inboundMail("arrived"));
  inbound.history = ["arrived"];
  inbound.head = "101";
  await releaseProviderQuota(grant.address);
  await receivePiece(ctx, "restarted");
  await receivePiece(ctx, "restarted");
  await receivePiece(ctx, "restarted");
  expect((await readProgress(ctx))?.receive_progress).toEqual({ cursor: "101" });
  expect(Number((await readProgress(ctx))?.receive_skipped)).toBe(1);
  expect((await listMailConversations(ctx, "inbox")).data).toHaveLength(16);
  expect(calls.full.filter((id) => id === "15")).toHaveLength(1);

  inbound.historyExpired = true;
  inbound.messages.delete("12");
  inbound.head = "102";
  await releaseProviderQuota(grant.address);
  await makeReceiveDue(ctx);
  for (let i = 0; i < 9; i++) {
    if ((await readProgress(ctx))?.receive_progress && i > 0) {
      const progress = (await readProgress(ctx))?.receive_progress;
      if (JSON.stringify(progress) === JSON.stringify({ cursor: "102" })) break;
    }
    await receivePiece(ctx);
  }
  expect((await listMailConversations(ctx, "inbox")).data).toHaveLength(15);
  expect(calls.full.filter((id) => id === "15")).toHaveLength(1);
});

async function usePersistentRecords() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  const db = createDb(url.toString());
  const stored = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => stored,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
  onTestFinished(async () => {
    installRecordPersistence(undefined);
    await closeDb(db);
  });
}

it("keeps private links, bodies and files behind the message boundary and discovers a later record", async () => {
  // The database links a record written later, so the records must really be stored.
  await usePersistentRecords();
  const { inbound, grant } = fakeGoogle();
  grant.address = "privacy@example.test";
  const { ctx, admin } = await createTestOrganization();
  const owner = await addAccessTestMember(ctx);
  const colleague = await addAccessTestMember(ctx);
  inbound.messages.set(
    "private",
    inboundMail("private", {}, { "Reply-To": "replies@example.test, team@example.test" }),
  );
  await connectMailbox(owner, ctx.orgSlug);
  await receivePiece(owner.ctx);
  const page = await listMailConversations(owner.ctx, "inbox");
  const message = page.data[0]?.messages[0];
  if (!message) throw new Error("Missing received message");
  expect(message.body).toBe("");
  const content = await readMailContent(owner.ctx, message.id);
  expect(content.bodyHtml).toBe('<b>Text</b><img data-blocked-src="https://example.test/pixel">');
  expect(content.replyTo).toEqual([
    { name: "", address: "replies@example.test" },
    { name: "", address: "team@example.test" },
  ]);
  const records = getRecordService(owner.ctx);
  const record = await records.create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    Email: allowed,
  });
  await records.sharing.save("Leads", record.id, {
    type: "private",
    revision: null,
    members: [{ kind: "user", id: colleague.user.id, level: "read", related: false }],
  });
  const scope = { module: "Leads" as const, recordId: record.id };
  expect(await repository.links(ctx.orgId, [message.id])).toMatchObject([{ recordId: record.id }]);
  expect((await listMailConversations(owner.ctx, scope)).data).toHaveLength(1);
  expect((await listMailConversations(ctx, scope)).data).toEqual([]);
  expect((await listMailConversations(colleague.ctx, scope)).data).toEqual([]);
  await expect(readMailContent(colleague.ctx, message.id)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(readMailContent(ctx, message.id)).rejects.toMatchObject({ code: "not_found" });

  const files = message.attachments;
  expect(files).toMatchObject([
    { name: "Small.pdf", downloadable: true },
    { name: "Large.pdf", unavailable: true },
  ]);
  const download = (actor: Actor, attachmentId: string) =>
    attachment(
      new Request(
        `${origin}${base}/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(attachmentId)}`,
        { headers: headers(actor, ctx.orgSlug) },
      ),
      { params: Promise.resolve({ id: message.id, attachmentId }) },
    );
  expect((await download(admin, files[0]?.id ?? "")).status).toBe(404);
  expect((await download(owner, files[1]?.id ?? "")).status).toBe(404);
  const file = await download(owner, files[0]?.id ?? "");
  expect(file.status).toBe(200);
  expect(file.headers.get("content-disposition")).toMatch(/^attachment/);
  expect(await file.text()).toBe("%PDF-1.7\n");
  await repository.setShared(ctx.orgId, message.id, true);
  expect((await listMailConversations(ctx, scope)).data).toHaveLength(1);
  expect((await listMailConversations(colleague.ctx, scope)).data).toHaveLength(1);
  expect((await download(admin, files[0]?.id ?? "")).status).toBe(200);
  await repository.setShared(ctx.orgId, message.id, false);
  expect((await listMailConversations(ctx, scope)).data).toEqual([]);
  expect((await download(admin, files[0]?.id ?? "")).status).toBe(404);
});

it("persists rate-limit waits, honors consent and expires a revoked grant", async () => {
  const { inbound, grant, calls } = fakeGoogle();
  grant.address = "backoff@example.test";
  const { ctx, admin } = await createTestOrganization();
  const pending = await begin(admin, ctx.orgSlug, false);
  expectResult(
    await finish(admin, pending.cookie, { state: pending.state, code }),
    ctx.orgSlug,
    "connected",
  );
  expect((await readProgress(ctx))?.receive_enabled).toBe(false);
  await requestGoogleReceiving(ctx);
  const queued = () =>
    withOrg(
      ctx,
      async (tx) =>
        (
          await tx.execute(sql`
    SELECT id, run_at FROM jobs WHERE organization_id = ${ctx.orgId} AND kind = 'mail_sync'
      AND status IN ('queued', 'running')`)
        ).rows,
    );
  expect(await queued()).toHaveLength(0);
  vi.stubEnv("GMAIL_OAUTH_CLIENT_ID", undefined);
  await requestGoogleReceiving(ctx, true);
  expect(await queued()).toHaveLength(0);
  vi.stubEnv("GMAIL_OAUTH_CLIENT_ID", "test-client");
  await Promise.all([
    requestGoogleReceiving(ctx, true),
    requestGoogleReceiving(ctx, true),
    requestGoogleReceiving(ctx),
    requestGoogleReceiving(ctx),
  ]);
  expect(await queued()).toHaveLength(1);
  inbound.messages.set("limited", inboundMail("limited"));
  inbound.limit = 429;
  const before = Date.now();
  await receivePiece(ctx);
  expect(Date.parse(String((await queued())[0]?.run_at))).toBeGreaterThanOrEqual(before + 11_000);
  await requestGoogleReceiving(ctx);
  expect(Date.parse(String((await queued())[0]?.run_at))).toBeGreaterThanOrEqual(before + 11_000);
  expect(calls.full).toEqual([]);

  inbound.limit = 403;
  await makeReceiveDue(ctx);
  await receivePiece(ctx);
  expect((await readProgress(ctx))?.receive_retry_at).toBeTruthy();
  await makeReceiveDue(ctx);
  grant.revokeAccess = true;
  await receivePiece(ctx);
  expect((await readProgress(ctx))?.status).toBe("error");
  expect(await queued()).toHaveLength(0);
});

it("keeps the CRM Sent copy, joins replies and sends them back using the Gmail thread", async () => {
  const { calls, grant, inbound } = fakeGoogle();
  grant.address = "threading@example.test";
  const { ctx, admin } = await createTestOrganization();
  await connectMailbox(admin, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box) throw new Error("Expected a mailbox");
  const own = await queueMail(admin, ctx.orgSlug, box.id);
  await work(ctx.orgId);
  const stored = await repository.findMessage(ctx.orgId, `${own.key}-sent`);
  if (!stored?.messageIdHeader) throw new Error("Expected a Message-ID");
  expect(stored.messageIdHeader).toMatch(/@example\.test>$/);
  expect(calls.sends[0]?.replace(/\r\n[ \t]+/g, " ")).toContain(
    `Message-ID: ${stored.messageIdHeader}`,
  );
  const providerHeader = "<provider-replaced@example.test>";
  inbound.messages.set(
    "accepted-message",
    inboundMail(
      "accepted-message",
      { labelIds: ["SENT"], threadId: "gmail-thread" },
      { From: grant.address, To: allowed, "Message-ID": providerHeader },
    ),
  );
  inbound.messages.set(
    "answer",
    inboundMail(
      "answer",
      { threadId: "gmail-thread" },
      { "In-Reply-To": providerHeader, References: providerHeader },
    ),
  );
  inbound.messages.set(
    "external-sent",
    inboundMail("external-sent", { labelIds: ["SENT"] }, { From: grant.address, To: allowed }),
  );
  await receivePiece(ctx);
  const sent = await listMailConversations(ctx, "sent");
  expect(sent.data).toHaveLength(2);
  const joined = sent.data.find((row) => row.messages.some((message) => message.id === stored.id));
  expect(joined?.messages.map((message) => message.folder).sort()).toEqual(["inbox", "sent"]);
  const inbox = await listMailConversations(ctx, "inbox");
  const answer = inbox.data
    .find((row) => row.id === joined?.id)
    ?.messages.find(({ folder }) => folder === "inbox");
  if (!answer) throw new Error("Expected a reply in the same conversation");
  grant.sendId = "reply-sent";
  await queueMail(admin, ctx.orgSlug, box.id, { replyToMessageId: answer.id });
  await work(ctx.orgId);
  expect(calls.threads.at(-1)).toBe("gmail-thread");
  expect(calls.sends.at(-1)).toContain("In-Reply-To: <answer@example.test>");
  expect(calls.sends.at(-1)?.replace(/\r\n[ \t]+/g, " ")).toContain(
    `References: ${providerHeader} <answer@example.test>`,
  );
});

it("rejects a second worker, fences disconnect during a fetch and resets for another address", async () => {
  const { grant, inbound, calls } = fakeGoogle();
  grant.address = "fence-one@example.test";
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  await connectMailbox(member, ctx.orgSlug);
  const [box] = await repository.mailboxesOf(ctx.orgId, member.user.id);
  if (!box) throw new Error("Expected a mailbox");
  const firstAccount = (await readProgress(member.ctx))?.receive_account;
  inbound.messages.set("interrupted", inboundMail("interrupted"));
  inbound.beforeFull = async () => {
    await requestGoogleReceiving(member.ctx);
    const competing = await mailReceiveQueue.claim({
      workerId: "another-worker",
      limit: 100,
      leaseMs: 60_000,
    });
    expect(competing.some((job) => job.organizationId === ctx.orgId)).toBe(false);
    for (const other of competing) await mailReceiveQueue.continueAt(fence(other), other.runAt);
    expect((await disconnectAs(member, ctx.orgSlug, box.id)).status).toBe(204);
  };
  await receivePiece(member.ctx);
  expect((await listMailConversations(member.ctx, "inbox")).data).toEqual([]);
  inbound.beforeFull = async () => {};
  await connectMailbox(member, ctx.orgSlug);
  expect((await readProgress(member.ctx))?.receive_account).toBe(firstAccount);
  await receivePiece(member.ctx);
  expect((await listMailConversations(member.ctx, "inbox")).data).toHaveLength(1);

  grant.address = "fence-two@example.test";
  await connectMailbox(member, ctx.orgSlug);
  expect((await readProgress(member.ctx))?.receive_account).not.toBe(firstAccount);
  expect((await readProgress(member.ctx))?.receive_progress).toBeNull();
  await receivePiece(member.ctx);
  expect((await listMailConversations(member.ctx, "inbox")).data).toHaveLength(2);
  expect(calls.full).toEqual(["interrupted", "interrupted", "interrupted"]);
  await removeMember(ctx, { userId: member.user.id });
  expect((await listMailConversations(ctx, "inbox")).data).toEqual([]);
  expect(await storedCredentials(ctx, box.id)).toBe(0);
});

it("isolates reused Gmail ids and rejects pending work in a sandbox", async () => {
  const { inbound, grant } = fakeGoogle();
  const left = await createTestOrganization();
  const right = await createTestOrganization();
  grant.address = "tenant-left@example.test";
  await connectMailbox(left.admin, left.ctx.orgSlug);
  grant.address = "tenant-right@example.test";
  await connectMailbox(right.admin, right.ctx.orgSlug);
  const [leftBox] = await repository.mailboxesOf(left.ctx.orgId, left.ctx.userId);
  const [rightBox] = await repository.mailboxesOf(right.ctx.orgId, right.ctx.userId);
  if (!leftBox?.credentialRef || !rightBox?.credentialRef) throw new Error("Expected both grants");
  const foreignCharge = await withOrg(right.ctx, (tx) =>
    tx.execute(sql`
      SELECT charge_google_mail_read(
        ${left.ctx.orgId}, ${leftBox.id}, ${leftBox.credentialRef}, 60
      ) AS charged`),
  );
  expect(foreignCharge.rows).toEqual([{ charged: false }]);
  inbound.messages.set("overlap", inboundMail("overlap", {}, { Subject: "Left" }));
  await receivePiece(left.ctx);
  inbound.messages.set("overlap", inboundMail("overlap", {}, { Subject: "Right" }));
  await receivePiece(right.ctx);
  expect((await listMailConversations(left.ctx, "inbox")).data[0]?.subject).toBe("Left");
  expect((await listMailConversations(right.ctx, "inbox")).data[0]?.subject).toBe("Right");

  await withOrg(right.ctx, async (tx) => {
    await tx.execute(
      sql`UPDATE organizations SET sandbox_of = ${left.ctx.orgId} WHERE id = ${right.ctx.orgId}`,
    );
    await tx.execute(
      sql`DELETE FROM jobs WHERE organization_id = ${right.ctx.orgId} AND kind = 'mail_sync'`,
    );
  });
  await expect(
    chargeMailboxReceive(
      { organizationId: right.ctx.orgId, id: rightBox.id, credentialRef: rightBox.credentialRef },
      60,
    ),
  ).rejects.toMatchObject({ code: "retryable" });
  await requestGoogleReceiving(right.ctx);
  const { rows } = await withOrg(right.ctx, (tx) =>
    tx.execute(sql`
    SELECT id FROM jobs WHERE organization_id = ${right.ctx.orgId} AND kind = 'mail_sync'`),
  );
  expect(rows).toEqual([]);
});

it("preserves CRM marks across replay and follows later Gmail mark and inbox changes", async () => {
  const { calls, grant, inbound } = fakeGoogle();
  grant.address = "marks@example.test";
  const { ctx, admin } = await createTestOrganization();
  const message = inboundMail("marks");
  inbound.messages.set("marks", message);
  await connectMailbox(admin, ctx.orgSlug);
  await receivePiece(ctx);
  const page = () => listMailConversations(ctx, "inbox");
  const id = (await page()).data[0]?.messages[0]?.id;
  if (!id) throw new Error("Expected a received message");
  await repository.setMarks(ctx.orgId, [id], { unread: false, starred: true });
  inbound.history = ["marks"];
  inbound.head = "101";
  await receivePiece(ctx);
  expect((await page()).data[0]).toMatchObject({ unread: false, starred: true });

  inbound.messages.set("marks", { ...message, labelIds: ["INBOX", "STARRED"] });
  await makeReceiveDue(ctx);
  await receivePiece(ctx);
  inbound.messages.set("marks", { ...message, labelIds: ["INBOX", "UNREAD"] });
  await makeReceiveDue(ctx);
  await receivePiece(ctx);
  expect((await page()).data[0]?.unread).toBe(true);
  expect((await page()).data[0]?.starred).toBeUndefined();

  inbound.messages.set("marks", { ...message, labelIds: ["TRASH"] });
  await makeReceiveDue(ctx);
  await receivePiece(ctx);
  expect((await page()).data).toEqual([]);
  expect(await repository.findMessage(ctx.orgId, id)).toBeDefined();
  expect(calls.full).toEqual(["marks"]);
  expect(calls.minimal).toEqual(["marks", "marks", "marks", "marks"]);
});
