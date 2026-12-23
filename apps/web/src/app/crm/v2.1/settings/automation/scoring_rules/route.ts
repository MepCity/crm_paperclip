import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => ({ scoring_rules: await scoringRules(ctx).list() }),
  { permission: { admin: "manageAutomation" } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    scoring_rule: await scoringRules(ctx).save(await readSetting(request)),
  }),
  { permission: { admin: "manageAutomation" } },
);
