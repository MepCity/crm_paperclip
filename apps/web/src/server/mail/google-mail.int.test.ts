import { createHash, randomUUID } from "node:crypto";
import { getSession, handleAuthRequest, removeMember, withOrg } from "@crm/core";
import { GMAIL_READ_SCOPE, GMAIL_SEND_SCOPE } from "@crm/core/mail/gmail";
import { createMailSendHandler, mailSendJobDefinition } from "@crm/core/mail/outbox";
import { createPostgresCredentialStore } from "@crm/core/mail/storage";
import {
  addAccessTestMember,
  createTestOrganization,
  createTestUser,
  runDueJobs,
} from "@crm/core/testing";
import { closeDb, createDb, sql } from "@crm/db";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/mail/google/callback/route";
import EmailConfigurationTabPage from "@/app/crm/[orgSlug]/settings/email-configuration/[tab]/page";
import { DELETE as disconnect } from "@/app/crm/v2.2/mail/mailboxes/[id]/route";
import { POST as connect } from "@/app/crm/v2.2/mail/mailboxes/google/connect/route";
import { GET as list } from "@/app/crm/v2.2/mail/mailboxes/route";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { jobCatalog, jobQueue } from "@/server/automation/queue";
import { getDraftStore } from "./drafts";
import { mailProvider } from "./provider";
import { listMailConversations } from "./service";
import { mailState } from "./state";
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
  const calls = { verifier: "", sends: [] as string[], revoked: [] as string[] };
  const grant = {
    scope: bothScopes,
    refresh: refresh as string | undefined,
    address: account,
    revokeAccess: false,
    lostAnswer: false,
    beforeProfile: async () => {},
  };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("http://127.0.0.1:8810");
    expect(init?.redirect).toBe("error");
    const body = new URLSearchParams(String(init?.body ?? ""));
    switch (url.pathname) {
      case "/token":
        if (body.get("grant_type") === "authorization_code") {
          calls.verifier = body.get("code_verifier") ?? "";
          expect(body.get("code")).toBe(code);
          expect(body.get("redirect_uri")).toBe(`${origin}/api/mail/google/callback`);
          expect(body.get("client_secret")).toBe(clientSecret);
          return Response.json({
            access_token: access,
            refresh_token: grant.refresh,
            scope: grant.scope,
          });
        }
        if (grant.revokeAccess)
          return Response.json({ error_description: providerBody }, { status: 400 });
        expect(body.get("refresh_token")).toBe(grant.refresh);
        return Response.json({ access_token: access, expires_in: 3600 });
      case "/revoke":
        calls.revoked.push(body.get("token") ?? "");
        return new Response(null, { status: 200 });
      case "/gmail/v1/users/me/profile":
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${access}`);
        await grant.beforeProfile();
        return Response.json({ emailAddress: grant.address, extra: providerBody });
      case "/gmail/v1/users/me/messages/send": {
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${access}`);
        const { raw } = JSON.parse(String(init?.body)) as { raw: string };
        calls.sends.push(Buffer.from(raw, "base64url").toString("utf8"));
        if (grant.lostAnswer) throw new Error(`${providerBody} ${access}`);
        return Response.json({ id: "accepted-message", extra: providerBody });
      }
      default:
        throw new Error("Unexpected Google endpoint");
    }
  });
  vi.stubGlobal("fetch", fetcher);
  return { calls, grant, fetcher };
}

beforeEach(() => {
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

async function begin(actor: Actor, slug: string) {
  const response = await connect(
    new Request(`${origin}${base}/mailboxes/google/connect`, {
      method: "POST",
      headers: headers(actor, slug),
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
  expect(result).toEqual({ data: [{ id: box.id, address: account, name: admin.user.name }] });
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
    attachments: [
      { ...file, contentType: "application/pdf", blobRef: `draft:${draft}:${file.id}` },
    ],
  });
  await store.discard(draft);
  const refused = await submit(admin, ctx.orgSlug, box.id, {
    bcc: [{ address: "other@example.test" }],
  });
  expect(refused.response.status).toBe(400);
  expect(await refused.response.text()).not.toContain(allowed);
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sends).toHaveLength(1);
  const raw = google.calls.sends[0];
  expect(raw).toContain(`From: ${account}\r\n`);
  expect(raw).toContain(`To: ${allowed}\r\n`);
  expect(raw).toContain(`Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`);
  expect(raw).toContain(Buffer.from(text).toString("base64"));
  expect(raw).toContain(Buffer.from("<p>Örnek ileti</p>").toString("base64"));
  expect(raw).toContain('filename="Quote.pdf"');
  expect(raw).toContain(Buffer.from(attachment).toString("base64"));
  expect(await repository.findOutboxItem(ctx.orgId, item.key)).toMatchObject({ status: "sent" });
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
  const user = await createTestUser({ email: allowed });
  const { ctx, admin } = await createTestOrganization(user);
  const other = await addAccessTestMember(ctx);
  await connectMailbox(admin, ctx.orgSlug);
  const message = {
    idempotencyKey: randomUUID(),
    module: "Leads",
    recordId: null,
    recipients: [admin.user.id],
    subject,
    body: text,
  };
  expect(await sendWorkflowMail(ctx, { ...message, recipients: [other.user.id] })).toBe("refused");
  expect(await sendWorkflowMail(ctx, message)).toBe("queued");
  expect(await work(ctx.orgId)).toMatchObject({ done: 1, failures: [] });
  expect(google.calls.sends).toHaveLength(1);
  expect(google.calls.sends[0]).toContain(`From: ${account}`);
});
