import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** The points each scoring rule gave the record. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => ({
    Entity_Scores__s: (
      (await getRecordService(ctx).ruleScores?.(params.module, params.recordId)) ?? []
    ).map((score) => ({
      Scoring_Rule: { id: score.ruleId, name: score.ruleName, active: score.active },
      Score: score.positive + score.negative,
      Positive_Score: score.positive,
      Negative_Score: score.negative,
      Touch_Point_Score: score.touchPositive + score.touchNegative,
      Touch_Point_Positive_Score: score.touchPositive,
      Touch_Point_Negative_Score: score.touchNegative,
    })),
  }),
  { permission: { module: "$module", action: "view" } },
);
