import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    product_rule: await cpqRules(ctx, "product").setActive(params.id, true),
  }),
  { permission: { feature: "productRules", action: "edit" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    product_rule: await cpqRules(ctx, "product").setActive(params.id, false),
  }),
  { permission: { feature: "productRules", action: "edit" } },
);
