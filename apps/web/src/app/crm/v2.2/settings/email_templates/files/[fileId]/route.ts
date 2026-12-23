import { apiRoute } from "@/lib/api/server";
import { fileResponse } from "@/server/mail/files";
import { getTemplateStore } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ fileId: string }>(
  async ({ ctx, params }) => fileResponse(await getTemplateStore(ctx).readFile(params.fileId)),
  { permission: { memberOnly: "The template store answers 404 for a template not visible." } },
);
