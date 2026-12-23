import { apiRoute } from "@/lib/api/server";
import { removeQueueView, updateQueueView } from "@/server/work-queues";

export const dynamic = "force-dynamic";

const OWN_VIEW = "The service checks owner or administrator, and manageViews for a shared view.";

export const PUT = apiRoute<{ viewId: string }>(
  async ({ ctx, params, request }) => ({
    data: await updateQueueView(ctx, params.viewId, await request.json()),
  }),
  { permission: { memberOnly: OWN_VIEW } },
);

export const DELETE = apiRoute<{ viewId: string }>(
  async ({ ctx, params }) => {
    await removeQueueView(ctx, params.viewId);
    return null;
  },
  { permission: { memberOnly: OWN_VIEW } },
);
