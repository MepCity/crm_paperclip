import { apiRoute } from "@/lib/api/server";
import { getMadeModules } from "@/lib/made-modules";

export const dynamic = "force-dynamic";

/** What a permanent delete of a made module would take along, and what stands in its way. */
export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => ({ deletion: await getMadeModules(ctx).deletion(params.module) }),
  { permission: { admin: "moduleCustomization" } },
);
