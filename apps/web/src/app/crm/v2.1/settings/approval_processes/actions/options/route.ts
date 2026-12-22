import { apiRoute } from "@/lib/api/server";
import { getApprovals } from "@/lib/approvals";

export const dynamic = "force-dynamic";

/** The users, roles and groups a step may name. */
export const GET = apiRoute(async ({ ctx }) => getApprovals().processes.approverOptions(ctx), {
  permission: { admin: "manageAutomation" },
});
