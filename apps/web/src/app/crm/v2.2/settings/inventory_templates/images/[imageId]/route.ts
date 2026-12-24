import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";
import { NotFoundError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { getInventoryTemplateStore } from "@/server/inventory-templates/service";

export const dynamic = "force-dynamic";

/** An image of a template, or `logo`: the logo of the organization. */
export const GET = apiRoute<{ imageId: string }>(
  async ({ ctx, params }) => {
    const image = await getInventoryTemplateStore(ctx).readImage(params.imageId);
    if (!image) throw new NotFoundError();
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        ...ATTACHMENT_DOWNLOAD_HEADERS,
        "Content-Type": image.mediaType,
        "Content-Disposition": contentDispositionAttachment(image.name),
      },
    });
  },
  {
    permission: { memberOnly: "The template store answers 404 for a template not visible." },
    // An `<img>` cannot send the header.
    orgFromQuery: true,
  },
);

/** Only the logo is taken away on its own; other images go with their templates. */
export const DELETE = apiRoute<{ imageId: string }>(
  async ({ ctx, params }) => {
    if (params.imageId !== "logo") throw new NotFoundError();
    await getInventoryTemplateStore(ctx).removeLogo();
    return { data: null };
  },
  { permission: { admin: "manageTemplates" } },
);
