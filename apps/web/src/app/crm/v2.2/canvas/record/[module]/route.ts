import { apiRoute } from "@/lib/api/server";
import { getCanvas, recordDesignPermission } from "@/lib/canvas";

export const dynamic = "force-dynamic";

/** The design of the caller's record page, cut down to what they may see. */
export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => ({ design: await getCanvas().recordDesign(ctx, params.module, null) }),
  { permission: recordDesignPermission },
);
