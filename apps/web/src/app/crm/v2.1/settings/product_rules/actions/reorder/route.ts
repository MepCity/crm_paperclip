import { apiRoute } from "@/lib/api/server";
import { readOrder } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

/** `ids` names every product rule once, in the new order. */
export const PUT = apiRoute(
  async ({ ctx, request }) => {
    await cpqRules(ctx, "product").reorder(await readOrder(request));
    return null;
  },
  { permission: { feature: "productRules", action: "edit" } },
);
