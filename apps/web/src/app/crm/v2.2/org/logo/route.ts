import { ValidationError } from "@crm/core/errors";
import {
  getOrganizationLogo,
  getOrganizationLogoVersion,
  removeOrganizationLogo,
  setOrganizationLogo,
} from "@crm/core/tenancy/logo";
import { LOGO_BYTES } from "@crm/core/tenancy/logo-limit";
import { apiRoute } from "@/lib/api/server";
import { noteSettings } from "@/server/audit-log/record";
import { readCodeUpload, uploadAnswer } from "@/server/code-upload";

export const dynamic = "force-dynamic";

/** The logo of the company; an image element cannot send the header with the organization. */
export const GET = apiRoute(
  async ({ ctx, request }) => {
    // Kept by the browser but asked for every time: nobody sees it after signing out.
    const tag = `"${await getOrganizationLogoVersion(ctx)}"`;
    const kept = { ETag: tag, "Cache-Control": "private, no-cache" };
    if (request.headers.get("If-None-Match") === tag)
      return new Response(null, { status: 304, headers: kept });
    const { type, bytes } = await getOrganizationLogo(ctx);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...kept,
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  },
  {
    permission: { memberOnly: "Every member sees the logo of the company on the home page." },
    orgFromQuery: true,
  },
);

export const POST = apiRoute(
  ({ ctx, request }) =>
    uploadAnswer(async () => {
      const { file } = await readCodeUpload(request, LOGO_BYTES);
      if (!file) throw new ValidationError({ file: ["picture"] });
      await setOrganizationLogo(ctx, file.bytes);
      await noteSettings(ctx, { area: "company_logo", action: "updated" });
      return { saved: true };
    }),
  { permission: { admin: "userManagement" } },
);

export const DELETE = apiRoute(
  async ({ ctx }) => {
    if (await removeOrganizationLogo(ctx))
      await noteSettings(ctx, { area: "company_logo", action: "deleted" });
    return { removed: true };
  },
  { permission: { admin: "userManagement" } },
);
