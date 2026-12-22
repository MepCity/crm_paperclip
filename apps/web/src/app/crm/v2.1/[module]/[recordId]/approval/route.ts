import { apiRoute } from "@/lib/api/server";
import { getApprovals } from "@/lib/approvals";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

/** The record's open approval (who decides, what the lock leaves the viewer), or null. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    await requireRecordRead(ctx, params.module, params.recordId);
    return {
      approval: await getApprovals().recordStatus(ctx, params.module, params.recordId),
    };
  },
  { permission: { module: "$module", action: "view" } },
);
