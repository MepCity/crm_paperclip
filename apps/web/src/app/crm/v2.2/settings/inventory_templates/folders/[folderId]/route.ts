import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

export const PATCH = apiRoute<{ folderId: string }>(
  async ({ ctx, params, request }) => {
    const { name } = await parseBody(request, z.object({ name: z.string() }));
    return { data: await getInventoryTemplateStore(ctx).renameFolder(params.folderId, name) };
  },
  { permission: { admin: "manageTemplates" } },
);

export const DELETE = apiRoute<{ folderId: string }>(
  async ({ ctx, params }) => {
    await getInventoryTemplateStore(ctx).deleteFolder(params.folderId);
    return { data: null };
  },
  { permission: { admin: "manageTemplates" } },
);
