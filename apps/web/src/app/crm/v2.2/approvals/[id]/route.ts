import { apiRoute } from "@/lib/api/server";
import { getApprovals } from "@/lib/approvals";
import { maskApprovalDetail } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => maskApprovalDetail(ctx, await getApprovals().detail(ctx, params.id)),
  {
    permission: {
      memberOnly: "Scoped to the signed-in actor by the service (approvals and notifications).",
    },
  },
);
