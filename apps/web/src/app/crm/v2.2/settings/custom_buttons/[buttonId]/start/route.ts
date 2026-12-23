import type { ButtonPress } from "@crm/core/custom-actions";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { startFor } from "@/modules/kiosks/localize";
import { jsonBody } from "@/server/access/route";
import { customButtons } from "@/server/custom-actions/service";

export const dynamic = "force-dynamic";

/** Runs the function or starts the kiosk of a button; the body is that of `open`. */
export const POST = apiRoute<{ buttonId: string }>(
  async ({ ctx, request, params, query }) => {
    const body = await jsonBody(request);
    const { record_ids: recordIds, record_id: recordId, form } = body;
    // The service checks the shape of what was sent.
    const press = (form ? { recordId, form } : { recordIds: recordIds ?? [] }) as ButtonPress;
    const outcome = await customButtons().start(
      ctx,
      query.module ?? "",
      params.buttonId,
      press,
      body.fresh === true,
    );
    return "kiosk" in outcome ? { kiosk: await startFor(ctx.userId, outcome.kiosk) } : outcome;
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
