import { apiRoute } from "@/lib/api/server";
import { permitThreshold } from "@/lib/api/wire/permit-threshold";

export const dynamic = "force-dynamic";

/** Also knows whether the record itself is exempt. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params, query }) =>
    permitThreshold(ctx, params.module, query.owner_id, params.recordId),
  { permission: { module: "$module", action: "view" } },
);
