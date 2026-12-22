import { apiRoute } from "@/lib/api/server";
import { getJourneys } from "@/lib/journeys";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

const NOT_FOUND = "Journey instance not found";

export const GET = apiRoute<{ id: string; instanceId: string }>(
  async ({ ctx, params }) => {
    const instance = await getJourneys().getJourneyInstance(ctx, params.instanceId);
    await requireRecordRead(ctx, instance.recordModule, instance.recordId, NOT_FOUND);
    return { instance };
  },
  {
    permission: {
      anyOf: [{ feature: "journeys", action: "view" }, { admin: "manageJourneys" }],
    },
  },
);

export const DELETE = apiRoute<{ id: string; instanceId: string }>(
  async ({ ctx, params }) => {
    const target = await getJourneys().getJourneyInstance(ctx, params.instanceId);
    await requireRecordRead(ctx, target.recordModule, target.recordId, NOT_FOUND);
    await requireRecordEdit(ctx, target.recordModule, target.recordId);
    const instance = await getJourneys().stopJourneyInstance(ctx, params.instanceId);
    return { instance };
  },
  {
    permission: {
      admin: "manageJourneys",
    },
  },
);
