import { apiRoute } from "@/lib/api/server";
import { readSettingChange } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ product_rule: await cpqRules(ctx, "product").get(params.id) }),
  { permission: { feature: "productRules", action: "view" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const { input, existing } = await readSettingChange(request, params.id);
    return { product_rule: (await cpqRules(ctx, "product").save(input, existing)).rule };
  },
  { permission: { feature: "productRules", action: "edit" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await cpqRules(ctx, "product").remove(params.id);
    return null;
  },
  { permission: { feature: "productRules", action: "delete" } },
);
