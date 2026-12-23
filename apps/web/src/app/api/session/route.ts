import { getSession } from "@crm/core";
import { noteActivity } from "@crm/core/security";
import { exemptRoute } from "@/lib/access/route-permission";
import { isSameOrigin } from "@/lib/api/same-origin";

const WHY = "Whether the own session is still open; needs no organization.";
const empty = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });

/** 204 while the session is open, 401 once it ended. Asking does not count as using it. */
export const GET = exemptRoute("memberOnly", WHY, async (request: Request) =>
  empty((await getSession(request.headers)) ? 204 : 401),
);

/** Notes that somebody used the page, where a policy ends sessions nobody uses. */
export const POST = exemptRoute("memberOnly", WHY, async (request: Request) => {
  if (!isSameOrigin(request)) return empty(403);
  const session = await getSession(request.headers);
  if (!session) return empty(401);
  await noteActivity(session.sessionId);
  return empty(204);
});
