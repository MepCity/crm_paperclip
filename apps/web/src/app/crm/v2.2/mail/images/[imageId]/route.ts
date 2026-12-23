import { NotFoundError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { getDraftStore } from "@/server/mail/drafts";
import { fileResponse } from "@/server/mail/files";
import { getTemplateStore } from "@/server/mail/templates";

export const dynamic = "force-dynamic";

/** An image that a template or a draft shows as `cid:<imageId>`. */
export const GET = apiRoute<{ imageId: string }>(
  async ({ ctx, params }) => {
    const image =
      (await getTemplateStore(ctx).readImage(params.imageId)) ??
      (await getDraftStore(ctx).readImage(params.imageId));
    if (!image) throw new NotFoundError();
    return fileResponse(image);
  },
  { permission: { memberOnly: "Only images of a visible template or of one's own draft." } },
);
