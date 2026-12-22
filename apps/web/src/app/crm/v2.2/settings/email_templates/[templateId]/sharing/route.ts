import { listShareTargets } from "@crm/core/documents";
import { apiRoute } from "@/lib/api/server";
import { getTemplateStore } from "@/server/mail/templates";
import { readMailJson } from "@/server/mail/write";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ templateId: string }>(
  async ({ ctx, params }) => ({
    data: await getTemplateStore(ctx).getSharing(params.templateId),
    targets: await listShareTargets(ctx),
  }),
  { permission: { admin: "manageTemplates" } },
);

export const PUT = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => ({
    data: await getTemplateStore(ctx).setSharing(params.templateId, await readMailJson(request)),
  }),
  { permission: { admin: "manageTemplates" } },
);
