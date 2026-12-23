import { readNotification } from "@crm/core/signals";
import { apiRoute } from "@/lib/api/server";
import { signalReader } from "@/lib/signals";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => readNotification(ctx, () => signalReader(ctx), params.id),
  {
    permission: {
      memberOnly: "Scoped to the signed-in actor by the service (approvals and notifications).",
    },
  },
);
