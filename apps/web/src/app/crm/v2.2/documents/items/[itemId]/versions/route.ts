import { DOCUMENT_MAX_BYTES } from "@crm/core/documents";
import { apiRoute } from "@/lib/api/server";
import { getDocumentStore } from "@/server/documents/service";
import { acceptUpload, readUpload } from "@/server/upload";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ itemId: string }>(
  async ({ ctx, params }) => ({ data: await getDocumentStore(ctx).listVersions(params.itemId) }),
  { permission: { feature: "documents", action: "view" } },
);

export const POST = apiRoute<{ itemId: string }>(
  async ({ ctx, params, request }) => {
    const upload = readUpload(request);
    return {
      data: [
        await acceptUpload(DOCUMENT_MAX_BYTES, () =>
          getDocumentStore(ctx).uploadVersion(params.itemId, upload),
        ),
      ],
    };
  },
  { permission: { feature: "documents", action: "view" } },
);
