import { apiRoute } from "@/lib/api/server";
import { answerCall } from "@/lib/client-code";

export const dynamic = "force-dynamic";

/** A record request of a script or a widget. The record service decides by the caller's rights. */
export const POST = apiRoute(
  async ({ ctx, request, attributeUsage }) =>
    answerCall(ctx, await request.json().catch(() => null), attributeUsage),
  { permission: { memberOnly: "The record service checks the rights of the person per request." } },
);
