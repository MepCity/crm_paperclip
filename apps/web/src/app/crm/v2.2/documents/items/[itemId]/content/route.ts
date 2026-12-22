import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";
import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";

export const dynamic = "force-dynamic";

/** Always a download: no stored file is ever shown by the browser as a page of this origin. */
export const GET = apiRoute<{ itemId: string }>(
  async ({ ctx, params, query }) => {
    const content = await getDocumentStore(ctx).readContent(params.itemId, query.version);
    return new Response(content.body, {
      headers: {
        ...ATTACHMENT_DOWNLOAD_HEADERS,
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Content-Type": content.mediaType,
        "Content-Disposition": contentDispositionAttachment(content.name),
        "Content-Length": String(content.size),
      },
    });
  },
  { permission: { feature: "documents", action: "view" } },
);
