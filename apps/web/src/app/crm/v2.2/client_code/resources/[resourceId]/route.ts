import { contentDispositionAttachment } from "@crm/core/attachments";
import { isFunctionAdmin } from "@crm/core/functions";
import { apiRoute } from "@/lib/api/server";
import { getStaticResources } from "@/lib/client-code";

export const dynamic = "force-dynamic";

/**
 * A static resource as data: plain text, a download, never a script of this origin. A page that
 * runs a script reads it and hands it to the sandbox. `?version=` is for administrators.
 */
export const GET = apiRoute<{ resourceId: string }>(
  async ({ ctx, params, query }) => {
    const { version } = query;
    const file =
      version !== undefined && (await isFunctionAdmin(ctx))
        ? await getStaticResources().download(ctx, params.resourceId, Number(version))
        : await getStaticResources().running(ctx, params.resourceId);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": contentDispositionAttachment(file.name),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  },
  {
    // A plain link sends no header.
    orgFromQuery: true,
    permission: { memberOnly: "Whoever a script runs for loads its files; others are not found." },
  },
);
