import { isAutomationModule } from "@crm/core/automation/model";
import { isFunctionAdmin } from "@crm/core/functions";
import { apiRoute } from "@/lib/api/server";
import { getApprovals } from "@/lib/approvals";
import { getActionLibrary } from "@/lib/automation";
import { getFunctions } from "@/lib/functions";

export const dynamic = "force-dynamic";

/** The users, roles and groups a step may name. */
export const GET = apiRoute(
  async ({ ctx, query }) => {
    const options = await getApprovals().processes.approverOptions(ctx);
    if (!isAutomationModule(query.module)) return options;
    const [savedActions, functions] = await Promise.all([
      getActionLibrary().choices(ctx, query.module),
      isFunctionAdmin(ctx).then((allowed) =>
        allowed ? getFunctions().choices(ctx, "automation") : undefined,
      ),
    ]);
    return { ...options, savedActions, functions };
  },
  {
    permission: { admin: "manageAutomation" },
  },
);
