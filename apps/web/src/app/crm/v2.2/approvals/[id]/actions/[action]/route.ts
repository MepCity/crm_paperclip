import { apiRoute } from "@/lib/api/server";
import { decisionAction, decisionSchema, parseOptionalBody } from "@/lib/api/wire/approvals";
import { getApprovals } from "@/lib/approvals";
import { maskApprovalDetail } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string; action: string }>(
  async ({ ctx, params, request }) => {
    const action = decisionAction(params.action);
    const body = await parseOptionalBody(request, decisionSchema);
    return maskApprovalDetail(ctx, await getApprovals().decide(ctx, params.id, action, body));
  },
  {
    permission: {
      memberOnly: "Scoped to the signed-in actor by the service (approvals and notifications).",
    },
  },
);
