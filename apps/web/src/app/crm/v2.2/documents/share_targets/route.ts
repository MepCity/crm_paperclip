import { listShareTargets } from "@crm/core/documents";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ ctx }) => ({ data: await listShareTargets(ctx) }), {
  permission: { feature: "documents", action: "view" },
});
