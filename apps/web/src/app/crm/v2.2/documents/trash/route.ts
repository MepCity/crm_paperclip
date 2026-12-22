import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => ({ data: await getDocumentStore(ctx).listTrash() }),
  { permission: { feature: "documents", action: "view" } },
);
