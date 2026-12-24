import { apiRoute } from "@/lib/api/server";
import { getAutomation } from "@/lib/automation";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

/** What workflow rules will do with the record by themselves, soonest first. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    await requireRecordRead(ctx, params.module, params.recordId);
    return {
      upcoming_actions: await getAutomation().upcoming(ctx.orgId, params.module, params.recordId),
    };
  },
  { permission: { module: "$module", action: "view" } },
);
