import { apiRoute } from "@/lib/api/server";
import { getTemplateStore } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

export const PUT = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => {
    await getTemplateStore(ctx).setFavorite(params.templateId, true);
    return { data: null };
  },
  { permission: { memberOnly: "A favorite is the member's own mark on a visible template." } },
);

export const DELETE = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => {
    await getTemplateStore(ctx).setFavorite(params.templateId, false);
    return { data: null };
  },
  { permission: { memberOnly: "A favorite is the member's own mark on a visible template." } },
);
