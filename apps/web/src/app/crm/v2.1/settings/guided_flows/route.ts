import { apiRoute } from "@/lib/api/server";
import { readSetting } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

/** In the order the rules are tried. */
export const GET = apiRoute(
  async ({ ctx }) => ({ guided_flows: await cpqRules(ctx, "guided").list() }),
  { permission: { admin: "moduleCustomization" } },
);

export const POST = apiRoute(
  async ({ ctx, request }) => ({
    guided_flow: (await cpqRules(ctx, "guided").save(await readSetting(request))).rule,
  }),
  { permission: { admin: "moduleCustomization" } },
);
