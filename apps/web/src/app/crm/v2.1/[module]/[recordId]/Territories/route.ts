import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** The territories of the record, how it got them, and what the viewer may change by hand. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    const records = getRecordService(ctx);
    // A record that is not visible is not found, with the feature on or off.
    await records.get(params.module, params.recordId);
    return {
      Territories: (await records.territories?.of(params.module, params.recordId)) ?? null,
    };
  },
  { permission: { module: "$module", action: "view" } },
);
