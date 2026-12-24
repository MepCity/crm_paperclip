import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { audienceChoices } from "@crm/core/audience";
import {
  allowedScopes,
  isMcpManager,
  MCP_SERVERS,
  mcpServerPath,
  serverAudiences,
} from "@crm/core/mcp";
import { notFound } from "next/navigation";
import type { McpPageData } from "@/modules/mcp/model";
import { appOrigin } from "./endpoint";
import { toolsOf } from "./servers";

/** The page of the MCP servers. It is missing to people who neither use nor manage them. */
export async function readMcpPage(ctx: OrgContext): Promise<McpPageData> {
  const [access, audiences] = await Promise.all([getAccessSnapshot(ctx), serverAudiences(ctx)]);
  const manager = isMcpManager(access);
  const { getData, executeActions } = access.permissions.features.mcp;
  if (!manager && !getData && !executeActions) notFound();
  return {
    orgSlug: ctx.orgSlug,
    choices: manager ? await audienceChoices(ctx) : null,
    servers: MCP_SERVERS.map((server) => {
      const audience = audiences.get(server.name) ?? null;
      return {
        name: server.name,
        key: server.key,
        tags: server.tags,
        url: server.available ? `${appOrigin()}${mcpServerPath(ctx.orgSlug, server.name)}` : null,
        tools: toolsOf(server.name).map(({ name, access }) => ({ name, access })),
        allowed: allowedScopes(access, server, audience).length > 0,
        audience: manager ? audience : null,
      };
    }),
  };
}
