import { apiRoute } from "@/lib/api/server";
import { cpqRules } from "@/lib/cpq";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  async ({ ctx, params }) => ({ guided_flow: await cpqRules(ctx, "guided").clone(params.id) }),
  { permission: { admin: "moduleCustomization" } },
);
