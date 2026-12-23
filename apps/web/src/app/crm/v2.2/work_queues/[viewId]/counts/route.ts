import { apiRoute } from "@/lib/api/server";
import { queueViewCounts } from "@/server/work-queues";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ viewId: string }>(
  async ({ ctx, params }) => ({ data: await queueViewCounts(ctx, params.viewId) }),
  {
    permission: {
      memberOnly: "Counts pass the record access policy; a closed module counts as null.",
    },
  },
);
