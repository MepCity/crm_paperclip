import { apiRoute } from "@/lib/api/server";
import { listDocumentItems, parseDocumentSort } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ folderId: string }>(
  async ({ ctx, params, query }) => ({
    data: await listDocumentItems(ctx, params.folderId, parseDocumentSort(query)),
  }),
  { permission: { feature: "documents", action: "view" } },
);
