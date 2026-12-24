import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import type { AccessSnapshot } from "../access/types";
import { rowsOf } from "../approvals/shared";
import { audienceChoices, knownSubjects } from "../audience";
import { type AudienceSubject, audienceSchema, isInAudience } from "../audience/model";
import { recordSettingChanges } from "../audit-log/record-settings";
import { errorText, ForbiddenError, NotFoundError, parseInput } from "../errors";
import { type OrgContext, withOrg } from "../tenancy";
import { MCP_SCOPES, MCP_SERVERS, type McpScope, type McpServerEntry } from "./catalogue";

/** Whom a server is for; null is everybody. */
export type ServerAudience = readonly AudienceSubject[] | null;

/** The access lists that were changed; a server that is missing is for everybody. */
export async function serverAudiences(ctx: OrgContext): Promise<Map<string, ServerAudience>> {
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(
        sql`SELECT server, audience FROM mcp_servers WHERE organization_id = ${ctx.orgId}`,
      ),
    ),
  );
  return new Map(rows.map((row) => [String(row.server), row.audience as ServerAudience]));
}

/** Whether somebody decides who may use the servers. */
export const isMcpManager = ({ profileKind, permissions }: AccessSnapshot): boolean =>
  profileKind === "administrator" || permissions.admin.userManagement;

export async function saveServerAudience(
  ctx: OrgContext,
  name: string,
  audience: ServerAudience,
): Promise<void> {
  if (!isMcpManager(await getAccessSnapshot(ctx)))
    throw new ForbiddenError(undefined, "permission_denied");
  const server = MCP_SERVERS.find((known) => known.name === name);
  if (!server?.available) throw new NotFoundError();
  const subjects =
    audience && knownSubjects(await audienceChoices(ctx), parseInput(audienceSchema, audience));
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`
      INSERT INTO mcp_servers (organization_id, server, audience, updated_by)
      VALUES (${ctx.orgId}, ${name}, ${subjects && JSON.stringify(subjects)}::jsonb, ${ctx.userId})
      ON CONFLICT (organization_id, server) DO UPDATE SET audience = EXCLUDED.audience,
        updated_at = now(), updated_by = EXCLUDED.updated_by`);
    await recordSettingChanges(ctx, [
      { area: "mcp_servers", action: "updated", targetId: name, targetName: name },
    ]);
  });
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
