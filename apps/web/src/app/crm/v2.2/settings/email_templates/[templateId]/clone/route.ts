import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getTemplateStore } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ templateId: string }>(
  async ({ ctx, params, request }) => {
    const { name } = await parseBody(request, z.object({ name: z.string() }));
    return { data: await getTemplateStore(ctx).clone(params.templateId, name) };
  },
  { permission: { admin: "manageTemplates" } },
);
