import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ product_rule: await cpqRules(ctx, "product").clone(params.id) }),
  { permission: { feature: "productRules", action: "create" } },
);
