import { apiRoute } from "@/lib/api/server";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ scoring_rule: await scoringRules(ctx).clone(params.id) }),
  { permission: { admin: "manageAutomation" } },
);
