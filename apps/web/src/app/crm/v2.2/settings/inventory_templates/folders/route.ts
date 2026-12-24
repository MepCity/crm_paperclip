import { TEMPLATE_USES } from "@crm/core/inventory-templates/model";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async ({ ctx, request }) => {
    const { name, use } = await parseBody(
      request,
      z.object({ name: z.string(), use: z.enum(TEMPLATE_USES).default("document") }),
    );
    return { data: await getInventoryTemplateStore(ctx).createFolder(name, use) };
  },
  { permission: { admin: "manageTemplates" } },
);
