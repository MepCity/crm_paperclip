import { apiRoute } from "@/lib/api/server";
import { searchDocuments } from "@/server/documents/service";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx, query }) => ({ data: await searchDocuments(ctx, query.q ?? "") }),
  { permission: { feature: "documents", action: "view" } },
);
