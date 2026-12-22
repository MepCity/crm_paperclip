import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ itemId: string; versionId: string }>(
  async ({ ctx, params }) => ({
    data: [await getDocumentStore(ctx).restoreVersion(params.itemId, params.versionId)],
  }),
  { permission: { feature: "documents", action: "view" } },
);
