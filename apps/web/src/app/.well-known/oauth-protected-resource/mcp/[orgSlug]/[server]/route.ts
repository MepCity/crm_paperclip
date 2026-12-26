import { findMcpResource } from "@crm/core/mcp";
import { schemaGate } from "@crm/core/schema-gate";
import { exemptRoute } from "@/lib/access/route-permission";
import { maintenanceResponse } from "@/server/maintenance";
import { protectedResource } from "@/server/mcp/oauth";
import { resolveMcpServer } from "@/server/mcp/servers";

/** Says nothing about whether the organization exists: a client asks before anybody signed in. */
export const GET = exemptRoute(
  "public",
  "Where to sign in to an MCP server.",
  async (
    request: Request,
    { params }: { params: Promise<{ orgSlug: string; server: string }> },
  ) => {
    if ((await schemaGate().state()) !== "ready") return maintenanceResponse(request);
    const { orgSlug, server: name } = await params;
    const server = await findMcpResource(orgSlug, name);
    return server?.enabled
      ? Response.json(protectedResource(orgSlug, resolveMcpServer(server)), {
          headers: { "Cache-Control": "no-store" },
        })
      : Response.json({ error: "not_found" }, { status: 404 });
  },
);
