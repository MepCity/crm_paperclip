import { apiRoute } from "@/lib/api/server";
import { assignmentThresholds } from "@/lib/assignment-thresholds";

export const dynamic = "force-dynamic";

const permission = { admin: "manageAutomation" } as const;

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    assignment_threshold: await assignmentThresholds(ctx).setActive(params.id, true),
  }),
  { permission },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    assignment_threshold: await assignmentThresholds(ctx).setActive(params.id, false),
  }),
  { permission },
);
