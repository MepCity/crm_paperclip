import { apiRoute } from "@/lib/api/server";
import { readVariableGroups, VARIABLES_PERMISSION } from "@/server/developer/variables";

export const dynamic = "force-dynamic";

export const GET = apiRoute(({ ctx }) => readVariableGroups(ctx), {
  permission: VARIABLES_PERMISSION,
});
