import { apiRoute } from "@/lib/api/server";
import { createQueueView } from "@/server/work-queues";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async ({ ctx, request }) => ({ data: await createQueueView(ctx, await request.json()) }),
  {
    permission: {
      memberOnly: "Everyone groups their own queues; sharing needs manageViews in the service.",
    },
  },
);
