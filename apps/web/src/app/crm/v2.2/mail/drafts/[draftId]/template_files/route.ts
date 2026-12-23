import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getDraftStore } from "@/server/mail/drafts";

export const dynamic = "force-dynamic";

/** Copies the images and attachments of a template into the draft; answers all attachments. */
export const POST = apiRoute<{ draftId: string }>(
  async ({ ctx, params, request }) => {
    const { templateId } = await parseBody(request, z.object({ templateId: z.uuid() }));
    return { data: await getDraftStore(ctx).addTemplateFiles(params.draftId, templateId) };
  },
  { permission: { memberOnly: "The author's own draft, and a template the author can see." } },
);
