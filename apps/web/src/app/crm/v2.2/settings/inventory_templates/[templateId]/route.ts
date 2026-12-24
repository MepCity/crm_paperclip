import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => ({
    data: await getInventoryTemplateStore(ctx).get(params.templateId),
  }),
  { permission: { memberOnly: "The template store answers 404 for a template not visible." } },
);

export const PATCH = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => ({
    data: await getInventoryTemplateStore(ctx).update(
      params.templateId,
      await readMailJson(request),
    ),
  }),
  { permission: { admin: "manageTemplates" } },
);

export const DELETE = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => {
    await getInventoryTemplateStore(ctx).delete(params.templateId);
    return { data: null };
  },
  { permission: { admin: "manageTemplates" } },
);
