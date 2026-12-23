import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const PUT = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    guided_flow: await cpqRules(ctx, "guided").setActive(params.id, true),
  }),
  { permission: { admin: "moduleCustomization" } },
);

export const DELETE = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({
    guided_flow: await cpqRules(ctx, "guided").setActive(params.id, false),
  }),
  { permission: { admin: "moduleCustomization" } },
);
