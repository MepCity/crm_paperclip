import { apiRoute } from "@/lib/api/server";
import {
  changeVariables,
  readVariable,
  removeVariable,
  VARIABLES_PERMISSION,
} from "@/server/developer/variables";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ variable: string }>(
  ({ ctx, params }) => readVariable(ctx, params.variable),
  { permission: VARIABLES_PERMISSION },
);
export const PUT = apiRoute<{ variable: string }>(
  ({ ctx, request, params }) => changeVariables(ctx, request, params.variable),
  { permission: VARIABLES_PERMISSION },
);
export const DELETE = apiRoute<{ variable: string }>(
  ({ ctx, params }) => removeVariable(ctx, params.variable),
  { permission: VARIABLES_PERMISSION },
);
