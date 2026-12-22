import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ itemId: string }>(
  async ({ ctx, params }) => ({ data: [await getDocumentStore(ctx).restore(params.itemId)] }),
  { permission: { feature: "documents", action: "view" } },
);
