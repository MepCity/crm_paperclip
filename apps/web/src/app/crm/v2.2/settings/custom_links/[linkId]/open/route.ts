import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { jsonBody } from "@/server/access/route";
import { customLinks } from "@/server/custom-actions/service";

export const dynamic = "force-dynamic";

/** The address of a link for the record in the body, as far as the reader may see the record. */
export const POST = apiRoute<{ linkId: string }>(
  async ({ ctx, request, params, query }) => {
    const { record_id: recordId } = await jsonBody(request, ["record_id"]);
    return {
      address: await customLinks().open(
        ctx,
        query.module ?? "",
        params.linkId,
        typeof recordId === "string" ? recordId : "",
      ),
    };
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
