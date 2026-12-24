import { exemptRoute } from "@/lib/access/route-permission";
import { authorizationServer } from "@/server/mcp/oauth";

// The address of the installation is known only where it runs.
export const dynamic = "force-dynamic";

export const GET = exemptRoute("public", "How AI clients sign people in.", () =>
  Response.json(authorizationServer()),
);
