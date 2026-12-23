import { countUnseen } from "@crm/core/signals";
import { apiRoute } from "@/lib/api/server";
import { signalReader } from "@/lib/signals";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ ctx }) => countUnseen(ctx, () => signalReader(ctx)), {
  permission: {
    memberOnly: "Scoped to the signed-in actor by the service (approvals and notifications).",
  },
});
