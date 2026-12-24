import { exemptRoute } from "@/lib/access/route-permission";
import { answerMcp } from "@/server/mcp/endpoint";

const handler = exemptRoute(
  "public",
  "An access token takes the place of the session; right and access list are checked there.",
  async (request: Request, { params }: { params: Promise<{ orgSlug: string; server: string }> }) =>
    answerMcp(request, await params),
);

export const GET = handler;
export const POST = handler;
export const DELETE = handler;
