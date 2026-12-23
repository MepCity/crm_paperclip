import { apiRoute } from "@/lib/api/server";
import { readSettingChange } from "@/lib/api/wire/automation-settings";
import { scoringRules } from "@/lib/scoring-rules";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ scoring_rule: await scoringRules(ctx).get(params.id) }),
  { permission: { admin: "manageAutomation" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const { input, existing } = await readSettingChange(request, params.id);
    return { scoring_rule: await scoringRules(ctx).save(input, existing) };
  },
  { permission: { admin: "manageAutomation" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await scoringRules(ctx).remove(params.id);
    return null;
  },
  { permission: { admin: "manageAutomation" } },
);
