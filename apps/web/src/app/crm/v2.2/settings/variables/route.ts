import { apiRoute } from "@/lib/api/server";
import {
  addVariables,
  changeVariables,
  readVariables,
  VARIABLES_PERMISSION,
} from "@/server/developer/variables";

export const dynamic = "force-dynamic";

export const GET = apiRoute(({ ctx, query }) => readVariables(ctx, query.group), {
  permission: VARIABLES_PERMISSION,
});
export const POST = apiRoute(({ ctx, request }) => addVariables(ctx, request), {
  permission: VARIABLES_PERMISSION,
});
export const PUT = apiRoute(({ ctx, request }) => changeVariables(ctx, request), {
  permission: VARIABLES_PERMISSION,
});
