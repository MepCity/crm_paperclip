import { DRAFT_ATTACHMENTS_MAX_BYTES } from "@crm/core/mail";
import { apiRoute } from "@/lib/api/server";
import { getDraftStore } from "@/server/mail/drafts";
import { acceptUpload, readUpload } from "@/server/upload";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ draftId: string }>(
  async ({ ctx, params, request }) => {
    const upload = readUpload(request);
    return {
      data: await acceptUpload(DRAFT_ATTACHMENTS_MAX_BYTES, () =>
        getDraftStore(ctx).addAttachment(params.draftId, upload),
      ),
    };
  },
  { permission: { memberOnly: "Drafts are personal; the draft store checks the author." } },
);
