import { apiRoute } from "@/lib/api/server";
import { getCanvas, recordDesignPermission } from "@/lib/canvas";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => ({
    design: await getCanvas().recordDesign(ctx, params.module, null, "form"),
  }),
  { permission: recordDesignPermission },
);
