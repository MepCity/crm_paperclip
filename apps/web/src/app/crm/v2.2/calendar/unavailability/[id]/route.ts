import { unavailability } from "@crm/core/calendar/unavailability";
import { apiRoute } from "@/lib/api/server";

export const dynamic = "force-dynamic";

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await unavailability.remove(ctx, params.id);
    return null;
  },
  { permission: { memberOnly: "The service removes only the signed-in member's own entry." } },
);
