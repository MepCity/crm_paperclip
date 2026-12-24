import { exemptRoute } from "@/lib/access/route-permission";
import { register } from "@/server/mcp/oauth";

export const POST = exemptRoute(
  "public",
  "A client introduces itself; nothing is stored.",
  register,
);
