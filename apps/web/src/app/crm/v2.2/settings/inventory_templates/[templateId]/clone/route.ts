import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => {
    const { name } = await parseBody(request, z.object({ name: z.string() }));
    return { data: await getInventoryTemplateStore(ctx).clone(params.templateId, name) };
  },
  { permission: { admin: "manageTemplates" } },
);
