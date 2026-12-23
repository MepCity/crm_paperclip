import { apiRoute } from "@/lib/api/server";
import { assignmentThresholds } from "@/lib/assignment-thresholds";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => assignmentThresholds(ctx).stats(params.id),
  { permission: { admin: "manageAutomation" } },
);
