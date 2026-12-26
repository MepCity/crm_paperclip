import { apiRoute } from "@/lib/api/server";
import { getCanvas } from "@/lib/canvas";

export const dynamic = "force-dynamic";

/** The list designs that are on, cut down to what the caller may see. */
export const GET = apiRoute<{ module: string }>(
  async ({ ctx, params }) => {
    const [designs, print] = await Promise.all([
      getCanvas().listDesigns(ctx, params.module),
      getCanvas().hasPrintDesign(ctx, params.module),
    ]);
    return { designs, print };
  },
  { permission: { module: "$module", action: "view" } },
);
