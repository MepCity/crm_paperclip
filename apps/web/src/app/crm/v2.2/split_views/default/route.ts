import { apiRoute } from "@/lib/api/server";
import { setDefaultSplitView } from "@/server/split-views";

export const dynamic = "force-dynamic";

export const PUT = apiRoute(
  async ({ ctx, request }) => {
    await setDefaultSplitView(ctx, await request.json());
    return null;
  },
  { permission: { memberOnly: "Scoped to the signed-in user." } },
);
