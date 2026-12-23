import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    price_rule: await cpqRules(ctx, "price").setActive(params.id, true),
  }),
  { permission: { feature: "priceRules", action: "edit" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    price_rule: await cpqRules(ctx, "price").setActive(params.id, false),
  }),
  { permission: { feature: "priceRules", action: "edit" } },
);
