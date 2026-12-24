import { recordApprovalActions } from "@crm/core/approvals/record-actions";
import { apiRoute } from "@/lib/api/server";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

/** What the review processes did with the record, newest first. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    await requireRecordRead(ctx, params.module, params.recordId);
    const actions = await recordApprovalActions(ctx, params.module, params.recordId);
    return { review_history: actions.filter(({ kind }) => kind === "review") };
  },
  { permission: { module: "$module", action: "view" } },
);
