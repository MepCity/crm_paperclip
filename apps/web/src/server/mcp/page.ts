import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { audienceChoices } from "@crm/core/audience";
import {
  allowedScopes,
  defaultMcpServer,
  GLOBAL_MCP_SERVER,
  isMcpManager,
  isOwnMcpServer,
  listMcpServerSettings,
  MCP_SERVERS,
  mcpServerPath,
} from "@crm/core/mcp";
import { notFound } from "next/navigation";
import type { McpPageData, ServerCard } from "@/modules/mcp/model";
import { appOrigin } from "./endpoint";
import { PROGRESSIVE_NAMES } from "./progressive";
import { resolveMcpServer } from "./servers";

/** The page of the MCP servers. It is missing to people who neither use nor manage them. */
export async function readMcpPage(ctx: OrgContext, settings = false): Promise<McpPageData> {
  const [access, rows] = await Promise.all([getAccessSnapshot(ctx), listMcpServerSettings(ctx)]);
  const manager = isMcpManager(access);
  const { getData, executeActions } = access.permissions.features.mcp;
  if (!manager && !getData && !executeActions) notFound();
  const admin = access.profileKind === "administrator";
  const choices = manager ? await audienceChoices(ctx) : null;
  const names = settings ? await userNameMap(ctx) : new Map<string, string>();
  const makeCard = (row: (typeof rows)[number], key: ServerCard["key"]): ServerCard => {
    const server = resolveMcpServer(row);
    return {
      id: row.id,
      name: row.name,
      key,
      tags: MCP_SERVERS.find(({ name }) => name === row.id)?.tags ?? [],
      description: row.description,
      url:
        settings || row.enabled
          ? `${appOrigin()}${mcpServerPath(ctx.orgSlug, row.resource)}`
          : null,
      enabled: row.enabled,
      allowed: row.enabled && allowedScopes(access, server, row.audience).length > 0,
      audience: manager ? row.audience : null,
      restricted: row.audience !== null,
      tools: server.global
        ? PROGRESSIVE_NAMES.map((name) => ({
            name,
            access: name === "executeTool" ? "execute" : "read",
          }))
        : server.tools.map(({ name, access, title }) => ({ name, access, title })),
      createdAt: row.createdAt,
      createdBy: row.createdBy ? names.get(row.createdBy) : undefined,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy ? names.get(row.updatedBy) : undefined,
    };
  };
  const stored = new Map(rows.map((row) => [row.id, row]));
  const builtin = (id: string, key: ServerCard["key"]) => {
    const row = stored.get(id) ?? defaultMcpServer(id);
    return row ? [makeCard(row, key)] : [];
  };
  const own = rows
    .filter(({ id }) => isOwnMcpServer(id))
    .map((row) => makeCard(row, "own"))
    .filter((card) => card.allowed || (settings && manager));
  return {
    orgSlug: ctx.orgSlug,
    choices,
    manager,
    admin,
    servers: [
      ...MCP_SERVERS.flatMap(({ name, key }) => builtin(name, key)),
      ...builtin(GLOBAL_MCP_SERVER, "global"),
      ...own,
    ],
  };
}
