import { randomBytes, randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { isoOrNull, type Row, rowsOf } from "../approvals/shared";
import { audienceChoices, knownSubjects } from "../audience";
import { audienceSchema } from "../audience/model";
import { recordSettingChanges } from "../audit-log/record-settings";
import { getDb } from "../database";
import { ConflictError, errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { requireMcpManager, type ServerAudience } from "./access";
import {
  availableServer,
  GLOBAL_MCP_SERVER,
  isMcpResource,
  isOwnMcpServer,
  MAX_MCP_SERVERS,
  MAX_MCP_TOOLS,
} from "./catalogue";

export interface McpServerSettings {
  id: string;
  resource: string;
  name: string;
  description: string | null;
  enabled: boolean;
  audience: ServerAudience;
  tools: string[] | null;
  createdAt: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

function fromRow(row: Row): McpServerSettings {
  return {
    id: String(row.server),
    resource: String(row.resource ?? row.server),
    name: String(row.display_name ?? row.server),
    description: row.description as string | null,
    enabled: Boolean(row.enabled),
    audience: row.audience as ServerAudience,
    tools: row.tools as string[] | null,
    createdAt: isoOrNull(row.created_at),
    createdBy: row.created_by as string | null,
    updatedAt: isoOrNull(row.updated_at),
    updatedBy: row.updated_by as string | null,
  };
}

const isFixed = (id: string) => Boolean(availableServer(id)) || id === GLOBAL_MCP_SERVER;

export function defaultMcpServer(id: string): McpServerSettings | null {
  return isFixed(id)
    ? {
        id,
        resource: id,
        name: id,
        description: null,
        enabled: true,
        audience: null,
        tools: null,
        createdAt: null,
        createdBy: null,
        updatedAt: null,
        updatedBy: null,
      }
    : null;
}

export async function listMcpServerSettings(ctx: OrgContext): Promise<McpServerSettings[]> {
  return withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT * FROM mcp_servers WHERE organization_id = ${ctx.orgId}
      ORDER BY created_at, server`),
    ).map(fromRow),
  );
}

export async function serverAudiences(ctx: OrgContext): Promise<Map<string, ServerAudience>> {
  return new Map((await listMcpServerSettings(ctx)).map(({ id, audience }) => [id, audience]));
}

async function readSettings(tx: Transaction, orgId: string, id: string, resource: boolean) {
  const column = resource && !isFixed(id) ? sql`resource` : sql`server`;
  const [row] = rowsOf(
    await tx.execute(sql`SELECT * FROM mcp_servers
    WHERE organization_id = ${orgId} AND ${column} = ${id}`),
  );
  const settings = row ? fromRow(row) : defaultMcpServer(id);
  return resource && settings?.resource !== id ? null : settings;
}

export const readMcpSettings = (ctx: OrgContext, id: string) =>
  withOrg(ctx, (tx) => readSettings(tx, ctx.orgId, id, false));

export const readMcpResourceSettings = (ctx: OrgContext, resource: string) =>
  withOrg(ctx, (tx) => readSettings(tx, ctx.orgId, resource, true));

/** Before consent or a bearer token, resolve a resource without exposing membership or access. */
export async function findMcpResource(orgSlug: string, resource: string) {
  if (!isMcpResource(resource)) return null;
  const [organization] = await getDb()
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, orgSlug));
  return organization
    ? readMcpResourceSettings(systemOrgContext(organization.id), resource)
    : defaultMcpServer(resource);
}

/** Serializes consent with changes that end connections and serializes the organization limit. */
export const lockMcpServers = (tx: Transaction, orgId: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-servers:${orgId}`}, 0))`);

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(2000);
const tools = z.array(z.string().min(1).max(128)).max(MAX_MCP_TOOLS);
const audience = audienceSchema.nullable();
const id = z.string().min(1).max(60);

const changeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), name, description, tools, audience }),
  z.object({ kind: z.literal("edit"), id, name, description, audience }),
  z.object({ kind: z.literal("tools"), id, tools }),
  z.object({ kind: z.literal("access"), id, audience }),
  z.object({ kind: z.literal("enable"), id }),
  z.object({ kind: z.literal("disable"), id }),
  z.object({ kind: z.literal("regenerate"), id }),
  z.object({ kind: z.literal("delete"), id }),
  z.object({ kind: z.literal("restore"), id }),
]);

export type McpServerChange = z.input<typeof changeSchema>;
const newResource = () => `custom_${randomBytes(32).toString("base64url")}`;
const normalizedName = (value: string) => value.normalize("NFKC").toLowerCase();

export async function changeMcpServer(
  ctx: OrgContext,
  input: McpServerChange,
  options: {
    knownTools?: ReadonlySet<string>;
    reservedNames?: readonly string[];
    legacyAudience?: boolean;
  } = {},
): Promise<string> {
  await requireMcpManager(ctx);
  const change = parseInput(changeSchema, input);
  const selected = "tools" in change ? [...new Set(change.tools)] : null;
  if (selected?.some((tool) => !options.knownTools?.has(tool)))
    throw new ValidationError(
      {},
      errorText("mcpUnknownTools", "Some selected tools are unavailable."),
    );
  const subjects =
    "audience" in change && change.audience
      ? knownSubjects(await audienceChoices(ctx), change.audience)
      : null;
  if (
    subjects &&
    !options.legacyAudience &&
    (!subjects.length || subjects.some(({ kind }) => kind !== "user"))
  )
    throw new ValidationError({}, errorText("mcpSelectUsers", "Select at least one user."));
  const displayName = "name" in change ? change.name : null;
  if (
    displayName &&
    [GLOBAL_MCP_SERVER, ...(options.reservedNames ?? [])].some(
      (reserved) => normalizedName(reserved) === normalizedName(displayName),
    )
  )
    throw duplicateName();
  if (displayName && availableServer(normalizedName(displayName))) throw duplicateName();

  return withOrg(ctx, async (tx) => {
    await lockMcpServers(tx, ctx.orgId);
    const creating = change.kind === "create";
    const server = creating ? null : await readSettings(tx, ctx.orgId, change.id, false);
    if (!creating && !server) throw new NotFoundError();
    const serverId = server?.id ?? `own_${randomUUID()}`;
    const own = isOwnMcpServer(serverId);
    if (
      (!own && ["edit", "delete"].includes(change.kind)) ||
      (serverId === GLOBAL_MCP_SERVER && change.kind !== "access") ||
      (own && change.kind === "restore")
    )
      throw new NotFoundError();

    if (creating || displayName) {
      const [check] = rowsOf(
        await tx.execute(sql`
        SELECT count(*)::int AS total,
          bool_or(lower(display_name) = lower(${displayName}) AND server <> ${serverId}) AS duplicate
        FROM mcp_servers WHERE organization_id = ${ctx.orgId} AND display_name IS NOT NULL`),
      );
      if (check?.duplicate) throw duplicateName();
      if (creating && Number(check?.total ?? 0) >= MAX_MCP_SERVERS)
        throw new ConflictError(
          errorText("mcpServerLimit", "An organization can have up to 200 custom servers."),
        );
    }

    const ending =
      change.kind === "delete" || change.kind === "disable" || change.kind === "regenerate";
    if (ending) {
      await tx.execute(
        sql`DELETE FROM mcp_grants WHERE organization_id = ${ctx.orgId} AND server = ${serverId}`,
      );
    }
    if (change.kind === "delete") {
      await tx.execute(
        sql`DELETE FROM mcp_servers WHERE organization_id = ${ctx.orgId} AND server = ${serverId}`,
      );
    } else {
      const reset = change.kind === "restore";
      const chosenTools = reset ? null : (selected ?? server?.tools ?? null);
      const serverAudience = reset || "audience" in change ? subjects : (server?.audience ?? null);
      const enabled =
        change.kind === "disable"
          ? false
          : reset || change.kind === "enable" || (server?.enabled ?? true);
      const resource =
        creating || change.kind === "regenerate"
          ? newResource()
          : server && server.resource !== server.id
            ? server.resource
            : null;
      const text = "description" in change ? change.description : (server?.description ?? null);
      const createdAt = creating ? sql`now()` : sql`${server?.createdAt ?? null}::timestamptz`;
      const createdBy = creating ? ctx.userId : (server?.createdBy ?? null);
      await tx.execute(sql`
        INSERT INTO mcp_servers (organization_id, server, audience, updated_by,
          display_name, description, resource, enabled, tools, created_at, created_by)
        VALUES (${ctx.orgId}, ${serverId}, ${serverAudience && JSON.stringify(serverAudience)}::jsonb, ${ctx.userId},
          ${displayName ?? (own ? server?.name : null)}, ${text}, ${resource}, ${enabled},
          ${chosenTools && JSON.stringify(chosenTools)}::jsonb, ${createdAt}, ${createdBy})
        ON CONFLICT (organization_id, server) DO UPDATE SET
          audience = EXCLUDED.audience, display_name = EXCLUDED.display_name,
          description = EXCLUDED.description, resource = EXCLUDED.resource, enabled = EXCLUDED.enabled,
          tools = EXCLUDED.tools, updated_at = now(), updated_by = EXCLUDED.updated_by`);
    }
    const action =
      change.kind === "create"
        ? "created"
        : change.kind === "delete"
          ? "deleted"
          : change.kind === "enable"
            ? "activated"
            : change.kind === "disable"
              ? "deactivated"
              : "updated";
    await recordSettingChanges(ctx, [
      {
        area: "mcp_servers",
        action,
        targetId: serverId,
        targetName: displayName ?? server?.name ?? serverId,
      },
    ]);
    return serverId;
  });
}

const duplicateName = () =>
  new ConflictError(errorText("mcpNameTaken", "A server with that name already exists."));

export async function saveServerAudience(ctx: OrgContext, name: string, audience: ServerAudience) {
  const change = { kind: "access" as const, id: name, audience: audience && [...audience] };
  if (!availableServer(name)) {
    await requireMcpManager(ctx);
    throw new NotFoundError();
  }
  await changeMcpServer(ctx, change, { legacyAudience: true });
}
