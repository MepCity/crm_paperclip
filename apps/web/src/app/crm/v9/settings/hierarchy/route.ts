import * as access from "@crm/core/access";
import { accessRoute, hierarchyFrom, jsonBody } from "@/server/access/route";

export const dynamic = "force-dynamic";

export const GET = accessRoute(async ({ ctx }) => ({
  hierarchy: await access.getHierarchyPreference(ctx),
}));

/** Body: `kind`, `unmanaged_people` and `version`, which the preview has answered. */
export const PUT = accessRoute(async ({ ctx, request }) => {
  const body = await jsonBody(request, ["kind", "unmanaged_people", "version"]);
  await access.saveHierarchy(ctx, hierarchyFrom(body), Number(body.version));
  return { hierarchy: await access.getHierarchyPreference(ctx) };
});
