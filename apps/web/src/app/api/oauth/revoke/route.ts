import { exemptRoute } from "@/lib/access/route-permission";
import { revoke } from "@/server/mcp/oauth";

export const POST = exemptRoute("public", "The token itself is the proof.", revoke);
