import { errorText, ValidationError } from "@crm/core/errors";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { getSignals } from "@/lib/signals";

export const dynamic = "force-dynamic";

const body = z.strictObject({ muted: z.array(z.string().min(1).max(60)).max(200) });

export const GET = apiRoute(async ({ ctx }) => ({ signals: await getSignals().choices(ctx) }), {
  permission: { memberOnly: "What the signed-in person wants to hear of; nobody else's." },
});

export const PUT = apiRoute(
  async ({ ctx, request }) => {
    const sent = body.safeParse(await request.json().catch(() => null));
    if (!sent.success)
      throw new ValidationError({
        muted: [errorText("signalsMuted", "Send the list of the signals you do not want.")],
      });
    return { signals: await getSignals().saveMuted(ctx, sent.data.muted) };
  },
  { permission: { memberOnly: "Changes only what the signed-in person wants to hear of." } },
);
