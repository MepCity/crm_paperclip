import { apiRoute } from "@/lib/api/server";
import { getBlueprintRunner } from "@/lib/blueprints";

export const dynamic = "force-dynamic";

/** Records that wait for a transition of the member, or of those below them. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({
    items: await getBlueprintRunner().waiting(ctx, query.scope === "all" ? "all" : "mine"),
  }),
  { permission: { memberOnly: "Lists only what the member may move on, decided by the service." } },
);
