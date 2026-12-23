import { operationRoute } from "@/lib/api/operation-route";
import { apiRoute } from "@/lib/api/server";
import { operations } from "@/lib/api/wire/operations";
import { getMadeModules } from "@/lib/made-modules";

export const dynamic = "force-dynamic";

export const GET = operationRoute(operations.module);

export const PATCH = operationRoute(operations.patchModule);

/** Only modules the organization made can be deleted; the delete is for good. */
export const DELETE = apiRoute<{ module: string }>(
  async ({ ctx, params }) => {
    const plural = await getMadeModules(ctx).delete(params.module);
    return { modules: [{ api_name: params.module, plural_label: plural, code: "SUCCESS" }] };
  },
  { permission: { admin: "moduleCustomization" } },
);
