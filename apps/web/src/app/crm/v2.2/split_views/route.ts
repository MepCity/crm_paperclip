import { apiRoute } from "@/lib/api/server";
import { createSplitView, listSplitViews } from "@/server/split-views";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, request }) => ({
    data: await listSplitViews(ctx, new URL(request.url).searchParams.get("module") ?? ""),
  }),
  {
    permission: {
      memberOnly: "The service opens the module for the reader and conceals hidden fields.",
    },
  },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({ data: await createSplitView(ctx, await request.json()) }),
  { permission: { memberOnly: "The service checks manageViews and the module." } },
);
