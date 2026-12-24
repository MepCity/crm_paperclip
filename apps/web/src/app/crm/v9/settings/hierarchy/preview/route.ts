import * as access from "@crm/core/access";
import { accessRoute, hierarchyFrom, jsonBody } from "@/server/access/route";

export const dynamic = "force-dynamic";

/** What saving `kind` and `unmanaged_people` would change; changes nothing. */
export const POST = accessRoute(async ({ ctx, request }) => ({
  effect: await access.previewHierarchy(
    ctx,
    hierarchyFrom(await jsonBody(request, ["kind", "unmanaged_people"])),
  ),
}));
