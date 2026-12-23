import { apiRoute } from "@/lib/api/server";
import { readSettingChange } from "@/lib/api/wire/automation-settings";
import { assignmentThresholds } from "@/lib/assignment-thresholds";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    assignment_threshold: await assignmentThresholds(ctx).get(params.id),
  }),
  { permission: { admin: "manageAutomation" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const { input, existing } = await readSettingChange(request, params.id);
    return { assignment_threshold: await assignmentThresholds(ctx).save(input, existing) };
  },
  { permission: { admin: "manageAutomation" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await assignmentThresholds(ctx).remove(params.id);
    return null;
  },
  { permission: { admin: "manageAutomation" } },
);
