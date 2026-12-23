import { apiRoute } from "@/lib/api/server";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

/** Starts scoring the records of the module; the answer does not wait for the end. */
export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ scoring_rule: await scoringRules(ctx).run(params.id) }),
  { permission: { admin: "manageAutomation" } },
);
