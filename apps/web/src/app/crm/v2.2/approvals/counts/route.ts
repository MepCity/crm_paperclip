import { apiRoute } from "@/lib/api/server";
import { getApprovals } from "@/lib/approvals";
import { getBlueprintRunner } from "@/lib/blueprints";

export const dynamic = "force-dynamic";

export const GET = apiRoute(
  async ({ ctx }) => {
    const [counts, jobs] = await Promise.all([
      getApprovals().counts(ctx),
      getBlueprintRunner().waiting(ctx),
    ]);
    return { ...counts, blueprint: jobs.length };
  },
  {
    permission: {
      memberOnly: "Scoped to the signed-in actor by the services (approvals and blueprints).",
    },
  },
);
