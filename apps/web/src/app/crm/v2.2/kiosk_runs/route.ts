import { apiRoute } from "@/lib/api/server";
import { getKioskRunner } from "@/lib/kiosks";
import { startFor } from "@/modules/kiosks/localize";

export const dynamic = "force-dynamic";

/** Opens a kiosk from one of its places, from a blueprint, or as its builder's trial. */
export const POST = apiRoute(
  async ({ ctx, request }) =>
    startFor(ctx.userId, await getKioskRunner().start(ctx, await request.json().catch(() => null))),
  { permission: { memberOnly: "The kiosk runner checks the place, the kiosk and the record." } },
);
