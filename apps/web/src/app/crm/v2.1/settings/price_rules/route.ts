import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

/** In the order the rules are tried. */
export const GET = apiRoute(
  async ({ ctx }) => ({ price_rules: await cpqRules(ctx, "price").list() }),
  { permission: { feature: "priceRules", action: "view" } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    price_rule: (await cpqRules(ctx, "price").save(await readSetting(request))).rule,
  }),
  { permission: { feature: "priceRules", action: "create" } },
);
