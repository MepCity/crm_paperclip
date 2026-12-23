import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { assignmentThresholds } from "@/lib/assignment-thresholds";

export const dynamic = "force-dynamic";

const permission = { admin: "manageAutomation" } as const;

export const GET = apiRoute(
  async ({ ctx }) => ({ assignment_thresholds: await assignmentThresholds(ctx).list() }),
  { permission },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    assignment_threshold: await assignmentThresholds(ctx).save(await readSetting(request)),
  }),
  { permission },
);
