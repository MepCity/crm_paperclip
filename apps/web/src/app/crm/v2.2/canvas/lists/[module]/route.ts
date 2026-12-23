import { apiRoute } from "@/lib/api/server";
import { getCanvas } from "@/lib/canvas";

export const dynamic = "force-dynamic";

/** The list designs that are on, cut down to what the caller may see. */
export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => ({ designs: await getCanvas().listDesigns(ctx, params.module) }),
  { permission: { module: "$module", action: "view" } },
);
