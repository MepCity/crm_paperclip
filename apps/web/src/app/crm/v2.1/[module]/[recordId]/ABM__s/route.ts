import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** Labels, score and segments of an account in account-based marketing. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => ({
    ABM__s: (await getRecordService(ctx).recordAbm?.(params.module, params.recordId)) ?? null,
  }),
  { permission: { module: "$module", action: "view" } },
);
