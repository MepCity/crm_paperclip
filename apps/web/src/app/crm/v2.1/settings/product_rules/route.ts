import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

/** In the order the rules are tried. */
export const GET = apiRoute(
  async ({ ctx }) => ({ product_rules: await cpqRules(ctx, "product").list() }),
  { permission: { feature: "productRules", action: "view" } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    product_rule: (await cpqRules(ctx, "product").save(await readSetting(request))).rule,
  }),
  { permission: { feature: "productRules", action: "create" } },
);
