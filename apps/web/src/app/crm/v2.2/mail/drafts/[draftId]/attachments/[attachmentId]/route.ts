import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";
import { apiRoute } from "@/lib/api/server";
import { getDraftStore } from "@/server/mail/drafts";

export const dynamic = "force-dynamic";

type Params = { draftId: string; attachmentId: string };

export const GET = apiRoute<Params>(
  async ({ ctx, params }) => {
    const file = await getDraftStore(ctx).readAttachment(params.draftId, params.attachmentId);
    return new Response(file.body, {
      headers: {
        ...ATTACHMENT_DOWNLOAD_HEADERS,
        "Content-Type": file.mediaType,
        "Content-Disposition": contentDispositionAttachment(file.name),
        "Content-Length": String(file.size),
      },
    });
  },
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);

export const DELETE = apiRoute<Params>(
  async ({ ctx, params }) => {
    await getDraftStore(ctx).removeAttachment(params.draftId, params.attachmentId);
    return { data: null };
  },
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);
