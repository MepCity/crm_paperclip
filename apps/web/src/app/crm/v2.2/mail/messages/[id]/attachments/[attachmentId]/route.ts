import { createMailService } from "@crm/core/mail/service";
import { openMessageAttachment } from "@crm/core/mail/storage";
import { apiRoute } from "@/lib/api/server";
import { blobs } from "@/server/documents/service";
import { fileResponse } from "@/server/mail/files";
import { googleReceiveConnector } from "@/server/mail/receiving";
import { mailReadSource } from "@/server/mail/service";

export const GET = apiRoute<{ id: string; attachmentId: string }>(
  async ({ ctx, params }) => {
    const service = createMailService(ctx, await mailReadSource.create(ctx));
    const file = await openMessageAttachment(
      ctx,
      blobs,
      () => service.getMessage(params.id),
      params.attachmentId,
      () => googleReceiveConnector(ctx.orgId),
    );
    return fileResponse(file);
  },
  { permission: { memberOnly: "Downloads require current permission to read the message." } },
);
