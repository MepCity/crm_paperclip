import { apiRoute } from "@/lib/api/server";
import { permitThreshold } from "@/lib/api/wire/permit-threshold";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params, query }) => permitThreshold(ctx, params.module, query.owner_id),
  { permission: { module: "$module", action: "view" } },
);
