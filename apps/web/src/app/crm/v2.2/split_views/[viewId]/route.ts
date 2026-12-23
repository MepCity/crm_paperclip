import { apiRoute } from "@/lib/api/server";
import { removeSplitView, updateSplitView } from "@/server/split-views";

export const dynamic = "force-dynamic";

const OWN_VIEW = "The service checks manageViews, and owner or administrator.";

export const PUT = apiRoute<{ viewId: string }>(
  async ({ ctx, params, request }) => ({
    data: await updateSplitView(ctx, params.viewId, await request.json()),
  }),
  { permission: { memberOnly: OWN_VIEW } },
);

export const DELETE = apiRoute<{ viewId: string }>(
  async ({ ctx, params }) => {
    await removeSplitView(ctx, params.viewId);
    return null;
  },
  { permission: { memberOnly: OWN_VIEW } },
);
