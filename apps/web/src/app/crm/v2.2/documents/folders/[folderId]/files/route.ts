import { DOCUMENT_MAX_BYTES } from "@crm/core/documents";
import { ValidationError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";
import { acceptUpload, readUpload } from "@/server/upload";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ folderId: string }>(
  async ({ ctx, params, query, request }) => {
    const onConflict = query.on_conflict ?? "fail";
    if (onConflict !== "fail" && onConflict !== "version" && onConflict !== "rename") {
      throw new ValidationError({ on_conflict: ["Send fail, version or rename."] });
    }
    const upload = readUpload(request);
    return {
      data: [
        await acceptUpload(DOCUMENT_MAX_BYTES, () =>
          getDocumentStore(ctx).uploadFile(params.folderId, upload, onConflict),
        ),
      ],
    };
  },
  { permission: { feature: "documents", action: "view" } },
);
