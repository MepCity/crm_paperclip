import { apiRoute } from "@/lib/api/server";
import { assignmentThresholds } from "@/lib/assignment-thresholds";

export const dynamic = "force-dynamic";

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    assignment_threshold: await assignmentThresholds(ctx).setActive(params.id, true),
  }),
  { permission: { admin: "manageAutomation" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    assignment_threshold: await assignmentThresholds(ctx).setActive(params.id, false),
  }),
  { permission: { admin: "manageAutomation" } },
);
