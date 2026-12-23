import { apiRoute } from "@/lib/api/server";
import { readSettingChange } from "@/lib/api/wire/automation-settings";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ guided_flow: await cpqRules(ctx, "guided").get(params.id) }),
  { permission: { admin: "moduleCustomization" } },
);

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params, request }) => {
    const { input, existing } = await readSettingChange(request, params.id);
    return { guided_flow: (await cpqRules(ctx, "guided").save(input, existing)).rule };
  },
  { permission: { admin: "moduleCustomization" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    await cpqRules(ctx, "guided").remove(params.id);
    return null;
  },
  { permission: { admin: "moduleCustomization" } },
);
