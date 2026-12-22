import { apiRoute } from "@/lib/api/server";
import { getJourneys } from "@/lib/journeys";
import { requireRecordRead } from "@/server/access/record-guard";

export const dynamic = "force-dynamic";

const NOT_FOUND = "Journey instance not found";

export const GET = apiRoute<{ id: string; instanceId: string }>(
  async ({ ctx, params }) => {
    const instance = await getJourneys().getJourneyInstance(ctx, params.instanceId);
    await requireRecordRead(ctx, instance.recordModule, instance.recordId, NOT_FOUND);
    const log = await getJourneys().getJourneyTransitionLog(ctx, params.instanceId);
    return { log, data: log };
  },
  {
    permission: {
      anyOf: [{ feature: "journeys", action: "view" }, { admin: "manageJourneys" }],
    },
  },
);
