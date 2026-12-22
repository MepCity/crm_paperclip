import { getAds } from "@/lib/ads";
import { apiRoute } from "@/lib/api/server";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    await requireRecordRead(ctx, params.module, params.recordId);
    const attributions = await getAds().getRecordAttributions(ctx, params.module, params.recordId);
    return { attributions };
  },
  { permission: { module: "$module", action: "view" } },
);
