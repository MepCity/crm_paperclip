import type { ButtonPress } from "@crm/core/custom-actions";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { jsonBody } from "@/server/access/route";
import { customButtons } from "@/server/custom-actions/service";

export const dynamic = "force-dynamic";

/** The address of a button for `record_ids`, or for the values of a `form` of `record_id`. */
export const POST = apiRoute<{ buttonId: string }>(
  async ({ ctx, request, params, query }) => {
    const {
      record_ids: recordIds,
      record_id: recordId,
      form,
    } = await jsonBody(request, ["record_ids", "record_id", "form"]);
    // The service checks the shape of what was sent.
    const press = (form ? { recordId, form } : { recordIds: recordIds ?? [] }) as ButtonPress;
    return {
      address: await customButtons().open(ctx, query.module ?? "", params.buttonId, press),
    };
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
