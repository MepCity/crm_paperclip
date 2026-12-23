import { apiRoute } from "@/lib/api/server";
import { submitWizard } from "@/server/wizards";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ wizardId: string }>(
  async ({ ctx, request, params }) => ({
    data: await submitWizard(ctx, params.wizardId, await request.json()),
  }),
  {
    permission: {
      memberOnly:
        "The wizard names its profiles, and the record service checks create or edit of its module.",
    },
  },
);
