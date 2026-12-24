import { availableServer } from "@crm/core/mcp";
import { exemptRoute } from "@/lib/access/route-permission";
import { protectedResource } from "@/server/mcp/oauth";

/** Says nothing about whether the organization exists: a client asks before anybody signed in. */
export const GET = exemptRoute(
  "public",
  "Where to sign in to an MCP server.",
  async (
    _request: Request,
    { params }: { params: Promise<{ orgSlug: string; server: string }> },
  ) => {
    const { orgSlug, server: name } = await params;
    const server = availableServer(name);
    return server
      ? Response.json(protectedResource(orgSlug, server))
      : Response.json({ error: "not_found" }, { status: 404 });
  },
);
