import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

const permission = { admin: "manageAutomation" } as const;

export const GET = apiRoute(
  async ({ ctx }) => ({ scoring_rules: await scoringRules(ctx).list() }),
  { permission },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    scoring_rule: await scoringRules(ctx).save(await readSetting(request)),
  }),
  { permission },
);
