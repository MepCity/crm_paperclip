import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** The segment of the record and, for who may see everything behind it, what it was made from. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => ({
    Segment__s:
      (await getRecordService(ctx).recordSegment?.(params.module, params.recordId)) ?? null,
  }),
  { permission: { module: "$module", action: "view" } },
);
