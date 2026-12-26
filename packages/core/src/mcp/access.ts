import { getAccessSnapshot } from "../access";
import type { AccessSnapshot } from "../access/types";
import { type AudienceSubject, isInAudience } from "../audience/model";
import { errorText, ForbiddenError } from "../errors";
import type { OrgContext } from "../tenancy";
import { MCP_SCOPES, type McpScope, type McpServerEntry } from "./catalogue";

/** Whom a server is for; null is everybody. */
export type ServerAudience = readonly AudienceSubject[] | null;

/** Whether somebody can configure servers. */
export const isMcpManager = ({ profileKind, permissions }: AccessSnapshot): boolean =>
  profileKind === "administrator" || permissions.admin.manageMcpServers;

export async function requireMcpManager(ctx: OrgContext): Promise<void> {
  if (!isMcpManager(await getAccessSnapshot(ctx)))
    throw new ForbiddenError(undefined, "permission_denied");
}

/**
 * What a person may do through a server now: the right of the profile and the access list, both of
 * them read anew each time. Empty when the server is closed to them.
 */
export function allowedScopes(
  access: AccessSnapshot,
  server: Pick<McpServerEntry, "access">,
  audience: ServerAudience,
): McpScope[] {
  if (audience && !isInAudience(access, audience)) return [];
  const { getData, executeActions } = access.permissions.features.mcp;
  return server.access
    .filter((kind) => (kind === "read" ? getData : executeActions))
    .map((kind) => MCP_SCOPES[kind]);
}

export const notAllowed = () =>
  new ForbiddenError(
    errorText(
      "mcpNotAllowed",
      'You may not use this MCP server. The profile right "API Access for MCP" and a place on the access list of the server are needed.',
    ),
    "permission_denied",
  );
