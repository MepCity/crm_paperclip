import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => {
    const store = getInventoryTemplateStore(ctx);
    return { data: await store.getSharing(params.templateId), targets: await store.shareTargets() };
  },
  { permission: { admin: "manageTemplates" } },
);

export const PUT = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => ({
    data: await getInventoryTemplateStore(ctx).setSharing(
      params.templateId,
      await readMailJson(request),
    ),
  }),
  { permission: { admin: "manageTemplates" } },
);
