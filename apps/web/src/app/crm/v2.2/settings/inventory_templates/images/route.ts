import { TEMPLATE_IMAGE_MAX_BYTES } from "@crm/core/inventory-templates";
import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";
import { acceptUpload, readUpload } from "@/server/upload";

export const dynamic = "force-dynamic";

/** Stores an image before its template is saved, or with `?use=logo` the organization's logo. */
export const POST = apiRoute(
  async ({ ctx, query, request }) => {
    const use = query.use === "logo" ? "logo" : "image";
    const upload = readUpload(request);
    return {
      data: await acceptUpload(TEMPLATE_IMAGE_MAX_BYTES, () =>
        getInventoryTemplateStore(ctx).upload(upload, use),
      ),
    };
  },
  { permission: { admin: "manageTemplates" } },
);
