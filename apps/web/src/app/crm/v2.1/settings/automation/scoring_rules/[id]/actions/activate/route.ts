import { apiRoute } from "@/lib/api/server";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

const permission = { admin: "manageAutomation" } as const;

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ scoring_rule: await scoringRules(ctx).setActive(params.id, true) }),
  { permission },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    scoring_rule: await scoringRules(ctx).setActive(params.id, false),
  }),
  { permission },
);
