import { recordPrivacy } from "@crm/core/compliance";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

/** The data privacy section of one record, for whoever may open the record. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => ({
    privacy: await recordPrivacy(ctx, params.module, params.recordId),
  }),
  { permission: { module: "$module", action: "view" } },
);
