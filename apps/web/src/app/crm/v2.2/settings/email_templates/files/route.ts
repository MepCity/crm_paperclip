import { TEMPLATE_ATTACHMENTS_MAX_BYTES, TEMPLATE_IMAGE_MAX_BYTES } from "@crm/core/mail";
import { apiRoute } from "@/lib/api/server";
import { getTemplateStore } from "@/server/mail/templates";
import { acceptUpload, readUpload } from "@/server/upload";

export const dynamic = "force-dynamic";

/** Stores a file before its template is saved. `?use=image` is for images shown in the body. */
export const POST = apiRoute(
  async ({ ctx, query, request }) => {
    const use = query.use === "image" ? "image" : "attachment";
    const upload = readUpload(request);
    const max = use === "image" ? TEMPLATE_IMAGE_MAX_BYTES : TEMPLATE_ATTACHMENTS_MAX_BYTES;
    return { data: await acceptUpload(max, () => getTemplateStore(ctx).upload(upload, use)) };
  },
  { permission: { admin: "manageTemplates" } },
);
