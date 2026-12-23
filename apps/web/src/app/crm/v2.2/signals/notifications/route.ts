import { apiRoute } from "@/lib/api/server";
import { raiseSignals } from "@/server/signals/raise";

export const dynamic = "force-dynamic";

/** Other programs raise the signals an administrator made (ADR 0039). */
export const POST = apiRoute(({ ctx, request }) => raiseSignals(ctx, request), {
  permission: { admin: "manageAutomation" },
});
