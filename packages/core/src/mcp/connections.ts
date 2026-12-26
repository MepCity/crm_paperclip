import { schema } from "@crm/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { iso, rowsOf } from "../approvals/shared";
import { recordSettingChanges } from "../audit-log/record-settings";
import type { SessionUser } from "../auth";
import { getDb } from "../database";
import { NotFoundError, parseInput } from "../errors";
import { accountRules } from "../security/effective";
import { idleEnd } from "../security/entry";
import { connectionContext, type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { uuidInput } from "../tenancy/validation";
import { MCP_SCOPES, type McpScope, mcpServerPath } from "./catalogue";
import type { McpClient } from "./clients";
import { connectionLimit } from "./limits";
import { pruneMcpLogs } from "./logs";
import { answersChallenge, newToken, organizationOf, sha256 } from "./secrets";
import { lockMcpServers, readMcpSettings } from "./servers";

/** Seconds. The code goes straight to the client; a refresh token counts from its last use. */
export const TOKEN_SECONDS = { code: 60, access: 60 * 60, refresh: 30 * 24 * 60 * 60 } as const;
/**
 * How long a refresh token may come again without harm. Clients send requests side by side, and
 * when the access token runs out several of them refresh at once with the same token.
 */
const TOGETHER_SECONDS = 10;
/** The last use is written at most this often; idle rules count in minutes. */
const USE_SECONDS = 30;
const DAY_MS = 24 * 60 * 60_000;

/** An error of the token address in the words of OAuth. */
export type TokenFault =
  | { error: "invalid_grant" | "invalid_target" }
  /** Seconds to wait before the next one. */
  | { error: "temporarily_unavailable"; wait: number };
export interface IssuedTokens {
  access: string;
  refresh: string;
  scopes: readonly McpScope[];
  expiresIn: number;
}

interface Grant {
  id: string;
  userId: string;
  server: string;
  clientId: string;
  clientName: string;
  scopes: McpScope[];
  createdAt: Date;
  lastUsedAt: Date | null;
}
interface Token {
  /** Used before, and not by a request that ran beside this one. */
  used: boolean;
  expired: boolean;
  challenge: string | null;
  redirectUri: string | null;
  slug: string;
  grant: Grant;
}

async function readToken(
  tx: Transaction,
  orgId: string,
  kind: "code" | "access" | "refresh",
  token: string,
): Promise<Token | null> {
  const [row] = rowsOf(
    await tx.execute(sql`
      SELECT t.used_at IS NOT NULL AND (t.kind = 'code'
          OR t.used_at < now() - make_interval(secs => ${TOGETHER_SECONDS})) AS used, t.expires_at <= now() AS expired, t.code_challenge,
        t.redirect_uri, o.slug, g.id, g.user_id, g.server, g.client_id, g.client_name, g.scopes,
        g.created_at, g.last_used_at
      FROM mcp_tokens t
      JOIN mcp_grants g ON g.organization_id = t.organization_id AND g.id = t.grant_id
      JOIN organizations o ON o.id = t.organization_id
      WHERE t.organization_id = ${orgId} AND t.token_hash = ${sha256(token)} AND t.kind = ${kind}
      ${kind === "access" ? sql`` : sql`FOR UPDATE OF g, t`}`),
  );
  if (!row) return null;
  return {
    used: Boolean(row.used),
    expired: Boolean(row.expired),
    challenge: row.code_challenge as string | null,
    redirectUri: row.redirect_uri as string | null,
    slug: String(row.slug),
    grant: {
      id: String(row.id),
      userId: String(row.user_id),
      server: String(row.server),
      clientId: String(row.client_id),
      clientName: String(row.client_name),
      scopes: row.scopes as McpScope[],
      createdAt: new Date(iso(row.created_at)),
      lastUsedAt: row.last_used_at ? new Date(iso(row.last_used_at)) : null,
    },
  };
}

const deleteGrant = (tx: Transaction, orgId: string, id: string) =>
  tx.execute(sql`DELETE FROM mcp_grants WHERE organization_id = ${orgId} AND id = ${id}`);

/** Tokens that expired, and connections that never came about or have no token left. */
async function sweep(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM mcp_tokens WHERE organization_id = ${orgId} AND expires_at < now()`);
  await tx.execute(sql`
    DELETE FROM mcp_grants g WHERE organization_id = ${orgId} AND NOT EXISTS (
      SELECT 1 FROM mcp_tokens t WHERE t.organization_id = g.organization_id AND t.grant_id = g.id)`);
}

/**
 * Removes what opens nothing any more: expired codes and tokens, connections without one, and those
 * that a new password or second factor ended. The automation runs it for every organization.
 */
export async function pruneConnections(orgId: string): Promise<void> {
  await withOrg(systemOrgContext(orgId), async (tx) => {
    await tx.execute(sql`
      DELETE FROM mcp_grants g WHERE organization_id = ${orgId} AND (
        EXISTS (SELECT 1 FROM users u
          WHERE u.id = g.user_id AND u.connections_ended_at > g.created_at)
        OR EXISTS (SELECT 1 FROM accounts a WHERE a.user_id = g.user_id
          AND a.password IS NOT NULL AND a.password_changed_at > g.created_at))`);
    await sweep(tx, orgId);
    await pruneMcpLogs(tx, orgId);
  });
}

/** What a person agreed to on the consent page, as a code for the client. */
export async function grantCode(
  ctx: OrgContext,
  input: {
    server: string;
    resource?: string;
    client: McpClient;
    scopes: readonly McpScope[];
    redirectUri: string;
    challenge: string;
  },
): Promise<string> {
  const code = newToken("code", ctx.orgId);
  await withOrg(ctx, async (tx) => {
    await lockMcpServers(tx, ctx.orgId);
    const server = await readMcpSettings(ctx, input.server);
    if (!server?.enabled || server.resource !== (input.resource ?? input.server))
      throw new NotFoundError();
    await sweep(tx, ctx.orgId);
    const [row] = rowsOf(
      await tx.execute(sql`
        INSERT INTO mcp_grants (organization_id, user_id, server, client_id, client_name, scopes)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${input.server}, ${input.client.id},
          ${input.client.name}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(input.scopes)}::jsonb)))
        RETURNING id`),
    );
    await tx.execute(sql`
      INSERT INTO mcp_tokens
        (organization_id, token_hash, grant_id, kind, expires_at, code_challenge, redirect_uri)
      VALUES (${ctx.orgId}, ${sha256(code)}, ${row?.id}, 'code',
        now() + make_interval(secs => ${TOKEN_SECONDS.code}), ${input.challenge}, ${input.redirectUri})`);
  });
  return code;
}

async function issue(tx: Transaction, orgId: string, grant: Grant): Promise<IssuedTokens> {
  const access = newToken("access", orgId);
  const refresh = newToken("refresh", orgId);
  await tx.execute(sql`
    INSERT INTO mcp_tokens (organization_id, token_hash, grant_id, kind, expires_at)
    VALUES
      (${orgId}, ${sha256(access)}, ${grant.id}, 'access',
        now() + make_interval(secs => ${TOKEN_SECONDS.access})),
      (${orgId}, ${sha256(refresh)}, ${grant.id}, 'refresh',
        now() + make_interval(secs => ${TOKEN_SECONDS.refresh}))`);
  return { access, refresh, scopes: grant.scopes, expiresIn: TOKEN_SECONDS.access };
}

/**
 * Trades a code or a refresh token for new tokens. Each works once: a value that comes back later
 * was copied, and nobody can tell which of the two is the client, so the connection ends.
 * The same happens to a code that arrives with the wrong proof.
 */
async function trade(
  kind: "code" | "refresh",
  token: string,
  input: { clientId: string; resource?: string | undefined; origin: string },
  proves: (found: Token) => boolean,
): Promise<IssuedTokens | TokenFault> {
  const orgId = organizationOf(kind, token);
  if (!orgId) return { error: "invalid_grant" };
  const system = systemOrgContext(orgId);
  const found = await withOrg(system, (tx) => readToken(tx, orgId, kind, token));
  if (!found) return { error: "invalid_grant" };
  const wait = found.grant.clientId === input.clientId ? connectionLimit(found.grant.id) : 0;
  if (wait) return { error: "temporarily_unavailable", wait };
  // Read before the lock is taken: the rules of an account look into other organizations.
  const over = await isOver(orgId, found.grant);
  const ctx = systemOrgContext(orgId, found.grant.userId);
  return withOrg(ctx, async (tx): Promise<IssuedTokens | TokenFault> => {
    const now = await readToken(tx, orgId, kind, token);
    if (!now) return { error: "invalid_grant" };
    const { grant } = now;
    if (now.used || over || grant.clientId !== input.clientId || !proves(now)) {
      await deleteGrant(tx, orgId, grant.id);
      return { error: "invalid_grant" };
    }
    if (now.expired) return { error: "invalid_grant" };
    const server = await readMcpSettings(ctx, grant.server);
    if (!server?.enabled) return { error: "invalid_grant" };
    const own = `${input.origin}${mcpServerPath(now.slug, server.resource)}`;
    if (input.resource !== undefined && input.resource.replace(/\/$/, "") !== own)
      return { error: "invalid_target" };
    await tx.execute(sql`
      UPDATE mcp_tokens SET used_at = coalesce(used_at, now())
      WHERE organization_id = ${orgId} AND token_hash = ${sha256(token)}`);
    if (kind === "code") {
      await tx.execute(sql`
        UPDATE mcp_grants SET connected_at = now()
        WHERE organization_id = ${orgId} AND id = ${grant.id}`);
      await recordSettingChanges(ctx, [
        {
          area: "mcp_connections",
          action: "created",
          targetId: grant.id,
          targetName: `${grant.clientName} → ${server.name}`,
        },
      ]);
    }
    return issue(tx, orgId, grant);
  });
}

export const tradeCode = (input: {
  code: string;
  clientId: string;
  redirectUri: string;
  verifier: string;
  resource?: string | undefined;
  origin: string;
}) =>
  trade(
    "code",
    input.code,
    input,
    ({ challenge, redirectUri }) =>
      redirectUri === input.redirectUri && answersChallenge(input.verifier, challenge ?? ""),
  );

export const tradeRefresh = (input: {
  refresh: string;
  clientId: string;
  resource?: string | undefined;
  origin: string;
}) => trade("refresh", input.refresh, input, () => true);

/** What a client says when it is removed there. Says nothing about whether the token was known. */
export async function revokeToken(token: string, clientId: string): Promise<void> {
  for (const kind of ["refresh", "access"] as const) {
    const orgId = organizationOf(kind, token);
    if (!orgId) continue;
    await withOrg(systemOrgContext(orgId), async (tx) => {
      const found = await readToken(tx, orgId, kind, token);
      if (found?.grant.clientId === clientId) await deleteGrant(tx, orgId, found.grant.id);
    });
  }
}

/** Whether a connection has ended by what happened to the account, or by its session rules. */
async function isOver(orgId: string, grant: Grant, now = new Date()): Promise<boolean> {
  const [account, rules] = await Promise.all([
    getDb()
      .select({
        ended: schema.users.connectionsEndedAt,
        password: schema.accounts.passwordChangedAt,
      })
      .from(schema.users)
      .leftJoin(
        schema.accounts,
        and(eq(schema.accounts.userId, schema.users.id), isNotNull(schema.accounts.password)),
      )
      .where(eq(schema.users.id, grant.userId)),
    accountRules(grant.userId),
  ]);
  const [row] = account;
  if (!row) return true;
  if ([row.ended, row.password].some((time) => time && time > grant.createdAt)) return true;
  if (!rules) return false;
  const { maxDays, maxSessions } = rules.session;
  if (maxDays && now.getTime() - grant.createdAt.getTime() > maxDays * DAY_MS) return true;
  const end = idleEnd(
    { createdAt: grant.createdAt, lastSeenAt: grant.lastUsedAt },
    rules.session,
    rules.sessionSince,
  );
  if (end && now > end) return true;
  if (!maxSessions) return false;
  // One client counts once, however many servers it is connected to.
  const newer = await withOrg(systemOrgContext(orgId, grant.userId), async (tx) =>
    rowsOf(
      await tx.execute(sql`
        SELECT count(DISTINCT client_id)::int AS count FROM mcp_grants
        WHERE organization_id = ${orgId} AND user_id = ${grant.userId}
          AND connected_at IS NOT NULL AND client_id <> ${grant.clientId}
          AND created_at > ${grant.createdAt.toISOString()}::timestamptz`),
    ),
  );
  return Number(newer[0]?.count ?? 0) >= maxSessions;
}

export interface Connection {
  ctx: OrgContext;
  grantId: string;
  client: { id: string; name: string };
  scopes: readonly McpScope[];
}

/**
 * Who sends a token to a server of an organization. Null when it opens nothing here, whatever the
 * reason; throws an `EntryRefusedError` when a policy keeps the person out for now.
 */
export async function openConnection(
  headers: Headers,
  token: string,
  asked: { orgSlug: string; server: string },
): Promise<Connection | null> {
  const orgId = organizationOf("access", token);
  if (!orgId) return null;
  const found = await withOrg(systemOrgContext(orgId), (tx) =>
    readToken(tx, orgId, "access", token),
  );
  if (!found || found.expired) return null;
  const { grant } = found;
  if (grant.server !== asked.server || found.slug !== asked.orgSlug) return null;
  if (await isOver(orgId, grant)) {
    await withOrg(systemOrgContext(orgId), (tx) => deleteGrant(tx, orgId, grant.id));
    return null;
  }
  const user = await userOf(grant.userId);
  const ctx = user && (await connectionContext(headers, user, orgId, asked.orgSlug));
  if (!ctx) return null;
  if (!grant.lastUsedAt || Date.now() - grant.lastUsedAt.getTime() > USE_SECONDS * 1000)
    await withOrg(ctx, (tx) =>
      tx.execute(sql`
        UPDATE mcp_grants SET last_used_at = now()
        WHERE organization_id = ${orgId} AND id = ${grant.id}`),
    );
  return {
    ctx,
    grantId: grant.id,
    client: { id: sha256(grant.clientId), name: grant.clientName },
    scopes: grant.scopes,
  };
}

async function userOf(id: string): Promise<SessionUser | null> {
  const [user] = await getDb()
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name })
    .from(schema.users)
    .where(eq(schema.users.id, id));
  return user ?? null;
}

export interface OwnConnection {
  id: string;
  clientName: string;
  server: string;
  canExecute: boolean;
  connectedAt: string;
  lastUsedAt: string | null;
}

/** The clients the signed-in person connected to this organization, newest first. */
export async function listConnections(ctx: OrgContext): Promise<OwnConnection[]> {
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
        SELECT g.id, client_name, coalesce(s.display_name, g.server) AS server, scopes, connected_at, last_used_at
        FROM mcp_grants g LEFT JOIN mcp_servers s ON s.organization_id = g.organization_id AND s.server = g.server
        WHERE g.organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
          AND connected_at IS NOT NULL AND EXISTS (
            SELECT 1 FROM mcp_tokens t WHERE t.organization_id = g.organization_id
              AND t.grant_id = g.id AND t.used_at IS NULL AND t.expires_at > now())
        ORDER BY connected_at DESC, g.id LIMIT 200`),
    ),
  );
  return rows.map((row) => ({
    id: String(row.id),
    clientName: String(row.client_name),
    server: String(row.server),
    canExecute: (row.scopes as string[]).includes(MCP_SCOPES.execute),
    connectedAt: iso(row.connected_at),
    lastUsedAt: row.last_used_at ? iso(row.last_used_at) : null,
  }));
}

/** Ends a connection of the signed-in person; its tokens go with it. */
export async function withdrawConnection(ctx: OrgContext, id: string): Promise<void> {
  const grantId = parseInput(uuidInput, id);
  await withOrg(ctx, async (tx) => {
    const [row] = rowsOf(
      await tx.execute(sql`
        DELETE FROM mcp_grants WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
          AND id = ${grantId} RETURNING client_name, server`),
    );
    if (!row) throw new NotFoundError();
    const server = await readMcpSettings(ctx, String(row.server));
    await recordSettingChanges(ctx, [
      {
        area: "mcp_connections",
        action: "deleted",
        targetId: grantId,
        targetName: `${row.client_name} → ${server?.name ?? row.server}`,
      },
    ]);
  });
}
