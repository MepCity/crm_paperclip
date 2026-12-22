import { apiRoute } from "@/lib/api/server";
import { getDocumentDetails } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ itemId: string }>(
  async ({ ctx, params }) => ({ data: [await getDocumentDetails(ctx, params.itemId)] }),
  { permission: { feature: "documents", action: "view" } },
);
