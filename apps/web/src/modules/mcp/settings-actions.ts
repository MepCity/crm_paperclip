"use server";

import { getAccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import {
  allowedScopes,
  changeMcpServer,
  isMcpManager,
  type McpLogFilters,
  type McpServerChange,
  readMcpLogs,
  readMcpSettings,
} from "@crm/core/mcp";
import { revalidatePath } from "next/cache";
import { english, turkish } from "@/i18n/catalogs";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { TOOL_GROUPS } from "@/server/mcp/registry";
import { resolveMcpServer, toolRegistry } from "@/server/mcp/servers";
import type { ToolGroup, ToolGroupKey } from "./model";

export async function loadMcpToolPicker(orgSlug: string) {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "manageMcpServers" });
    const groups: ToolGroup[] = TOOL_GROUPS.filter(({ tools }) => tools.length > 0).map(
      ({ key, tools }) => ({
        key: key as ToolGroupKey,
        tools: tools.map(({ name, title }) => ({ name, title })),
      }),
    );
    return { groups };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function updateMcpServer(orgSlug: string, change: McpServerChange) {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "manageMcpServers" });
    const id = await changeMcpServer(ctx, change, {
      knownTools: new Set(toolRegistry.keys()),
      reservedNames: [english.mcp.servers, turkish.mcp.servers].flatMap((servers) =>
        Object.values(servers).map(({ name }) => name),
      ),
    });
    revalidatePath(`/crm/${orgSlug}/settings/mcp`);
    revalidatePath(`/crm/${orgSlug}/tab/mcp`);
    return { id };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function loadMcpLogs(orgSlug: string, id: string, filters: McpLogFilters) {
  declareActionExempt("memberOnly", "server access and scope are checked against current settings");
  const ctx = await requireOrgContext(orgSlug);
  try {
    const [access, server] = await Promise.all([getAccessSnapshot(ctx), readMcpSettings(ctx, id)]);
    if (
      !server ||
      (!isMcpManager(access) &&
        (!server.enabled ||
          !allowedScopes(access, resolveMcpServer(server), server.audience).length))
    )
      throw new NotFoundError();
    return { page: await readMcpLogs(ctx, server.id, filters) };
  } catch (error) {
    return actionErrorState(error);
  }
}
