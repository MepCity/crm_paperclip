import { apiRoute } from "@/lib/api/server";
import { runWizardTool } from "@/server/wizards";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ wizardId: string }>(
  async ({ ctx, params, request }) => ({
    data: await runWizardTool(ctx, params.wizardId, await request.json()),
  }),
  {
    permission: {
      memberOnly: "Wizard tools check the saved placement, profile and record permissions.",
    },
  },
);
