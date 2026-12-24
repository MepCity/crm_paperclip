import { createHash, randomBytes } from "node:crypto";
import { eq, schema, sql } from "@crm/db";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccessSnapshot } from "../access";
import { getSession } from "../auth";
import { resetAuthThrottleForTests } from "../auth/throttle";
import { getDb } from "../database";
import { saveDefaultPolicy } from "../security/policies";
import { type OrgContext, removeMember, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  allowedScopes,
  availableServer,
  grantCode,
  listConnections,
  MCP_SCOPES,
  openConnection,
  pruneConnections,
  registerClient,
  revokeToken,
  saveServerAudience,
  serverAudiences,
  tradeCode,
  tradeRefresh,
  withdrawConnection,
} from "./index";
import { MCP_LIMITS } from "./limits";

const SERVER = "crm-data-insights";
const ORIGIN = "https://crm.example";
const REDIRECT = "https://client.example/cb";
const HERE = "192.0.2.10";
const headers = new Headers({ "x-forwarded-for": HERE });

// The library's own limits per address start with it; they are not what is tested here.
beforeAll(() => getSession(new Headers()));
beforeEach(() => {
  resetAuthThrottleForTests();
  vi.stubEnv("TRUST_PROXY", "1");
});
afterEach(() => vi.unstubAllEnvs());

const newClient = (name = "Test client") => {
  const client = registerClient({ client_name: name, redirect_uris: [REDIRECT] });
  if (!client) throw new Error("not registered");
  return client;
};

async function askCode(ctx: OrgContext, client = newClient()) {
  const verifier = randomBytes(32).toString("base64url");
  const code = await grantCode(ctx, {
    server: SERVER,
    client,
    scopes: [MCP_SCOPES.read],
    redirectUri: REDIRECT,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { code, verifier, clientId: client.id, redirectUri: REDIRECT, origin: ORIGIN };
}

async function connect(ctx: OrgContext, client = newClient()) {
  const tokens = await tradeCode(await askCode(ctx, client));
  if ("error" in tokens) throw new Error(tokens.error);
  return { ...tokens, client };
}

const open = (ctx: OrgContext, token: string, asked: { orgSlug?: string; server?: string } = {}) =>
  openConnection(headers, token, { orgSlug: ctx.orgSlug, server: SERVER, ...asked });
const refresh = (tokens: { refresh: string; client: { id: string } }) =>
  tradeRefresh({ refresh: tokens.refresh, clientId: tokens.client.id, origin: ORIGIN });
/** Lets the ten seconds pass in which a refresh token may come again. */
const later = (ctx: OrgContext) =>
  withOrg(ctx, (tx) =>
    tx.execute(sql`UPDATE mcp_tokens SET used_at = used_at - interval '11 seconds'`),
  );

describe("connections of AI clients", () => {
  it("opens the organization of the person, and nothing else", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: other } = await createTestOrganization();
    const { access, refresh: second } = await connect(ctx);
    expect(await open(ctx, access)).toMatchObject({
      ctx: { orgId: ctx.orgId, userId: ctx.userId },
      scopes: ["mcp:read"],
    });
    expect(await open(ctx, access, { orgSlug: other.orgSlug })).toBeNull();
    expect(await open(ctx, access, { server: "crm-automation" })).toBeNull();
    expect(await open(ctx, second)).toBeNull();
    expect(await open(ctx, `${access.slice(0, -1)}_`)).toBeNull();
    // The organization inside the token only says where to look.
    const moved = access.replace(ctx.orgId.replaceAll("-", ""), other.orgId.replaceAll("-", ""));
    expect(await open(other, moved)).toBeNull();
  });

  it("stores no token in the clear", async () => {
    const { ctx } = await createTestOrganization();
    const { access, refresh: second } = await connect(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(
        sql`SELECT t::text AS text FROM mcp_tokens t WHERE organization_id = ${ctx.orgId}`,
      ),
    );
    expect(rows).toHaveLength(3);
    for (const token of [access, second]) {
      // The secret part may hold "_" itself.
      const secret = token.replace(/^[a-z]+_[0-9a-f]{32}_/, "");
      expect(secret).toHaveLength(43);
      expect(JSON.stringify(rows)).not.toContain(secret);
    }
  });

  it("ends the connection when a code comes back", async () => {
    const { ctx } = await createTestOrganization();
    const asked = await askCode(ctx);
    const tokens = await tradeCode(asked);
    if ("error" in tokens) throw new Error(tokens.error);
    expect(await tradeCode(asked)).toEqual({ error: "invalid_grant" });
    expect(await open(ctx, tokens.access)).toBeNull();
  });

  it("gives nothing for a code with the wrong proof, client, address or server", async () => {
    const { ctx } = await createTestOrganization();
    for (const wrong of [
      { verifier: randomBytes(32).toString("base64url") },
      { clientId: newClient("Another").id },
      { redirectUri: `${REDIRECT}/other` },
    ]) {
      const asked = await askCode(ctx);
      expect(await tradeCode({ ...asked, ...wrong })).toEqual({ error: "invalid_grant" });
      expect(await tradeCode(asked)).toEqual({ error: "invalid_grant" });
    }
    const asked = await askCode(ctx);
    expect(
      await tradeCode({ ...asked, resource: `${ORIGIN}/mcp/${ctx.orgSlug}/crm-automation` }),
    ).toEqual({ error: "invalid_target" });
    expect(
      await tradeCode({ ...asked, resource: `${ORIGIN}/mcp/${ctx.orgSlug}/${SERVER}` }),
    ).toHaveProperty("access");
  });

  it("lets a code run out", async () => {
    const { ctx } = await createTestOrganization();
    const asked = await askCode(ctx);
    await withOrg(ctx, (tx) => tx.execute(sql`UPDATE mcp_tokens SET expires_at = now()`));
    expect(await tradeCode(asked)).toEqual({ error: "invalid_grant" });
  });

  it("leaves nothing behind of what ended", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member, user } = await addAccessTestMember(ctx);
    const kept = await connect(ctx);
    await askCode(ctx);
    const refreshed = await connect(ctx);
    if ("error" in (await refresh(refreshed))) throw new Error("not refreshed");
    await connect(member);
    const left = () =>
      withOrg(ctx, async (tx) => {
        const count = async (table: "mcp_grants" | "mcp_tokens") => {
          const { rows } = await tx.execute(
            sql`SELECT count(*)::int AS count FROM ${sql.identifier(table)}
              WHERE organization_id = ${ctx.orgId}`,
          );
          return Number(rows[0]?.count);
        };
        return [await count("mcp_grants"), await count("mcp_tokens")];
      });
    await pruneConnections(ctx.orgId);
    // Nothing has run out: a used refresh token stays, so that its return is noticed.
    expect(await left()).toEqual([4, 12]);
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mcp_tokens SET expires_at = now() - interval '1 second'
        WHERE kind = 'code' AND organization_id = ${ctx.orgId}`),
    );
    await getDb()
      .update(schema.users)
      .set({ connectionsEndedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.users.id, user.id));
    await pruneConnections(ctx.orgId);
    expect(await left()).toEqual([2, 6]);
    expect(await open(ctx, kept.access)).not.toBeNull();
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE mcp_tokens SET expires_at = now() - interval '1 second'
        WHERE organization_id = ${ctx.orgId}`),
    );
    await pruneConnections(ctx.orgId);
    expect(await left()).toEqual([0, 0]);
  });

  it("cleans the connections that a new password ended", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member, user } = await addAccessTestMember(ctx);
    const [ended, kept] = [await connect(member), await connect(ctx)];
    await getDb()
      .update(schema.accounts)
      .set({ passwordChangedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.accounts.userId, user.id));
    await pruneConnections(ctx.orgId);
    expect(await listConnections(member)).toEqual([]);
    expect(await refresh(ended)).toEqual({ error: "invalid_grant" });
    expect(await open(ctx, kept.access)).not.toBeNull();
  });

  it("never cleans a connection that is being refreshed", async () => {
    const { ctx } = await createTestOrganization();
    const all = await Promise.all(Array.from({ length: 12 }, () => connect(ctx)));
    for (let round = 0; round < 5; round++) {
      // Everything but the refresh token in hand has run out.
      await withOrg(ctx, (tx) =>
        tx.execute(sql`UPDATE mcp_tokens SET expires_at = now() - interval '1 second'
          WHERE kind <> 'refresh' OR used_at IS NOT NULL`),
      );
      const [next] = await Promise.all([
        Promise.all(all.map((tokens) => refresh(tokens))),
        ...Array.from({ length: 4 }, () => pruneConnections(ctx.orgId)),
      ]);
      for (const [index, tokens] of next.entries()) {
        if ("error" in tokens) throw new Error(tokens.error);
        Object.assign(all[index] as object, tokens);
      }
      for (const { access } of all) expect(await open(ctx, access)).not.toBeNull();
    }
    expect(await listConnections(ctx)).toHaveLength(12);
  });

  it("makes one connection wait that refreshes without end, and no other", async () => {
    const { ctx } = await createTestOrganization();
    const [busy, calm] = [await connect(ctx), await connect(ctx)];
    const answers = [];
    for (let time = 0; time < MCP_LIMITS.connection; time++) answers.push(await refresh(busy));
    expect(answers.at(-1)).toMatchObject({ error: "temporarily_unavailable" });
    expect(await refresh(calm)).toHaveProperty("access");
    // It has only to wait.
    expect(await open(ctx, busy.access)).not.toBeNull();
  });

  it("changes the refresh token with every use and ends when an old one comes back", async () => {
    const { ctx } = await createTestOrganization();
    const first = await connect(ctx);
    const next = await refresh(first);
    if ("error" in next) throw new Error(next.error);
    expect(next.refresh).not.toBe(first.refresh);
    expect(await open(ctx, next.access)).not.toBeNull();
    // Requests of one client that ran side by side.
    expect(await refresh(first)).toHaveProperty("access");
    await later(ctx);
    expect(await refresh(first)).toEqual({ error: "invalid_grant" });
    expect(await open(ctx, next.access)).toBeNull();
    expect(await refresh({ ...next, client: first.client })).toEqual({ error: "invalid_grant" });
  });

  it("refuses a refresh token in the hands of another client", async () => {
    const { ctx } = await createTestOrganization();
    const tokens = await connect(ctx);
    expect(await refresh({ ...tokens, client: newClient("Thief") })).toEqual({
      error: "invalid_grant",
    });
    expect(await open(ctx, tokens.access)).toBeNull();
  });

  it("is listed for its person and withdrawn by them alone", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: colleague } = await addAccessTestMember(ctx);
    const tokens = await connect(ctx, newClient("My assistant"));
    await askCode(ctx, newClient("Never came back"));
    const [mine, ...rest] = await listConnections(ctx);
    expect(rest).toEqual([]);
    expect(mine).toMatchObject({ clientName: "My assistant", server: SERVER, canExecute: false });
    const id = mine?.id ?? "";
    expect(await listConnections(colleague)).toEqual([]);
    await expect(withdrawConnection(colleague, id)).rejects.toMatchObject({ code: "not_found" });
    await withdrawConnection(ctx, id);
    expect(await open(ctx, tokens.access)).toBeNull();
    expect(await refresh(tokens)).toEqual({ error: "invalid_grant" });
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(
        sql`SELECT action FROM audit_log WHERE organization_id = ${ctx.orgId}
        AND area = 'mcp_connections' ORDER BY occurred_at`,
      ),
    );
    expect(rows).toEqual([{ action: "created" }, { action: "deleted" }]);
  });

  it("ends when the client says goodbye", async () => {
    const { ctx } = await createTestOrganization();
    const tokens = await connect(ctx);
    await revokeToken(tokens.refresh, newClient("Another").id);
    expect(await open(ctx, tokens.access)).not.toBeNull();
    await revokeToken(tokens.refresh, tokens.client.id);
    expect(await open(ctx, tokens.access)).toBeNull();
  });
});

describe("what ends a connection from outside", () => {
  it("leaving the organization, also after coming back", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member, user } = await addAccessTestMember(ctx);
    const tokens = await connect(member);
    await removeMember(ctx, { userId: user.id });
    expect(await open(ctx, tokens.access)).toBeNull();
    expect(await refresh(tokens)).toEqual({ error: "invalid_grant" });
    await getDb()
      .insert(schema.memberships)
      .values({ organizationId: ctx.orgId, userId: user.id, role: "member" });
    expect(await open(ctx, tokens.access)).toBeNull();
  });

  it("a new password and a lock that was put on or taken off", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member, user } = await addAccessTestMember(ctx);
    const one = await connect(member);
    await getDb()
      .update(schema.accounts)
      .set({ password: "another" })
      .where(eq(schema.accounts.userId, user.id));
    expect(await refresh(one)).toEqual({ error: "invalid_grant" });
    const two = await connect(member);
    expect(await open(member, two.access)).not.toBeNull();
    await getDb()
      .update(schema.users)
      .set({ connectionsEndedAt: new Date(Date.now() + 1000) })
      .where(eq(schema.users.id, user.id));
    expect(await open(member, two.access)).toBeNull();
  });

  it("the address rule keeps out for now, without ending it", async () => {
    const { ctx } = await createTestOrganization();
    const { access } = await connect(ctx);
    await saveDefaultPolicy(ctx, { addresses: [HERE] }, HERE);
    const elsewhere = new Headers({ "x-forwarded-for": "203.0.113.7" });
    const asked = { orgSlug: ctx.orgSlug, server: SERVER };
    await expect(openConnection(elsewhere, access, asked)).rejects.toMatchObject({
      code: "address_not_allowed",
    });
    expect(await open(ctx, access)).not.toBeNull();
  });

  it("a second factor that is asked for keeps out until there is one", async () => {
    const { ctx } = await createTestOrganization();
    const { access } = await connect(ctx);
    await saveDefaultPolicy(ctx, { secondFactor: { required: true } }, HERE);
    await expect(open(ctx, access)).rejects.toMatchObject({ code: "second_factor_required" });
  });

  it("the session rules: age, silence and number", async () => {
    const { ctx } = await createTestOrganization();
    const back = (minutes: number) =>
      withOrg(ctx, (tx) =>
        tx.execute(sql`UPDATE mcp_grants SET created_at = created_at - make_interval(mins => ${minutes}),
          last_used_at = last_used_at - make_interval(mins => ${minutes})`),
      );
    const old = await connect(ctx);
    await saveDefaultPolicy(ctx, { session: { maxDays: 1 } }, HERE);
    expect(await open(ctx, old.access)).not.toBeNull();
    await back(25 * 60);
    expect(await open(ctx, old.access)).toBeNull();

    const silent = await connect(ctx);
    await saveDefaultPolicy(ctx, { session: { idleMinutes: 30 } }, HERE);
    // Nobody is silent for longer than the rule exists.
    await withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE security_policies SET updated_at = now() - interval '1 day'`),
    );
    await getDb()
      .update(schema.accessVersions)
      .set({ version: sql`version + 1` })
      .where(eq(schema.accessVersions.organizationId, ctx.orgId));
    expect(await open(ctx, silent.access)).not.toBeNull();
    await back(31);
    expect(await refresh(silent)).toEqual({ error: "invalid_grant" });

    await saveDefaultPolicy(ctx, { session: { maxSessions: 1 } }, HERE);
    const first = await connect(ctx, newClient("First"));
    const second = await connect(ctx, newClient("Second"));
    expect(await open(ctx, first.access)).toBeNull();
    expect(await open(ctx, second.access)).not.toBeNull();
  });
});

describe("who may use a server", () => {
  const server = availableServer(SERVER);
  if (!server) throw new Error("no server");

  it("needs the right of the profile and a place on the access list", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addAccessTestMember(ctx);
    const admin = await getAccessSnapshot(ctx);
    const standard = await getAccessSnapshot(member);
    expect(allowedScopes(admin, server, null)).toEqual(["mcp:read"]);
    expect(allowedScopes(standard, server, null)).toEqual([]);
    const allowed = structuredClone({ permissions: standard.permissions });
    allowed.permissions.features.mcp = { getData: true, executeActions: false };
    const may = { ...standard, ...allowed };
    expect(allowedScopes(may, server, null)).toEqual(["mcp:read"]);
    expect(allowedScopes(may, server, [{ kind: "user", id: ctx.userId }])).toEqual([]);
    expect(allowedScopes(may, server, [{ kind: "profile", id: may.profileId }])).toEqual([
      "mcp:read",
    ]);
    expect(allowedScopes(may, { access: ["read", "execute"] }, null)).toEqual(["mcp:read"]);
  });

  it("is decided by those who manage users, and noted", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addAccessTestMember(ctx);
    const list = [{ kind: "user" as const, id: ctx.userId }];
    await expect(saveServerAudience(member, SERVER, list)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(saveServerAudience(ctx, "crm-nothing", list)).rejects.toMatchObject({
      code: "not_found",
    });
    await saveServerAudience(ctx, SERVER, [...list, { kind: "user", id: "gone" }]);
    expect((await serverAudiences(member)).get(SERVER)).toEqual(list);
    await saveServerAudience(ctx, SERVER, null);
    expect((await serverAudiences(ctx)).get(SERVER)).toBeNull();
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT count(*)::int AS count FROM audit_log
        WHERE organization_id = ${ctx.orgId} AND area = 'mcp_servers'`),
    );
    expect(rows).toEqual([{ count: 2 }]);
  });
});
