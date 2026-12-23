import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ price_rule: await cpqRules(ctx, "price").clone(params.id) }),
  { permission: { feature: "priceRules", action: "create" } },
);
