import { exemptRoute } from "@/lib/access/route-permission";
import { token } from "@/server/mcp/oauth";

export const POST = exemptRoute("public", "A code or refresh token is the proof.", token);
