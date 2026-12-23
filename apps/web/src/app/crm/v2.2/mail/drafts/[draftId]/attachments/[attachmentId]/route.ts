import { apiRoute } from "@/lib/api/server";
import { getDraftStore } from "@/server/mail/drafts";
import { fileResponse } from "@/server/mail/files";

export const dynamic = "force-dynamic";

type Params = { draftId: string; attachmentId: string };

export const GET = apiRoute<Params>(
  async ({ ctx, params }) => {
    const file = await getDraftStore(ctx).readAttachment(params.draftId, params.attachmentId);
    return fileResponse(file);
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
