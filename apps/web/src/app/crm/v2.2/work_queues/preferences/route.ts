import { apiRoute } from "@/lib/api/server";
import { setQueuePreferences } from "@/server/work-queues";

export const dynamic = "force-dynamic";

export const PUT = apiRoute(
  async ({ ctx, request }) => {
    await setQueuePreferences(ctx, await request.json());
    return null;
  },
  { permission: { memberOnly: "Scoped to the signed-in user." } },
);
