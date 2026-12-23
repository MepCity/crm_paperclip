import { apiRoute } from "@/lib/api/server";
import { readSettingChange } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ price_rule: await cpqRules(ctx, "price").get(params.id) }),
  { permission: { feature: "priceRules", action: "view" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const { input, existing } = await readSettingChange(request, params.id);
    return { price_rule: (await cpqRules(ctx, "price").save(input, existing)).rule };
  },
  { permission: { feature: "priceRules", action: "edit" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await cpqRules(ctx, "price").remove(params.id);
    return null;
  },
  { permission: { feature: "priceRules", action: "delete" } },
);
