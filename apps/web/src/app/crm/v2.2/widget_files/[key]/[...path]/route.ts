import { WIDGET_SANDBOX } from "@crm/core/client-code/model";
import { exemptRoute } from "@/lib/access/route-permission";
import { getWidgets } from "@/lib/client-code";
import { appOrigin } from "@/lib/web-tabs";

export const dynamic = "force-dynamic";

/**
 * A file of a packed widget. The policy makes it a page without an origin wherever it is opened,
 * also in a tab of its own, and lets it load nothing but its own folder, the interface and the
 * addresses its administrator listed.
 */
export const GET = exemptRoute(
  "public",
  "A frame without an origin sends no cookie; the signed key names the session, checked each time.",
  async (request: Request, context: { params: Promise<{ key: string; path: string[] }> }) => {
    const { key, path } = await context.params;
    const file = await getWidgets().file(request.headers, key, path.join("/"));
    const origin = appOrigin();
    const own = `${origin}/crm/v2.2/widget_files/${key}/`;
    const from = [own, ...(file?.hosts ?? [])].join(" ");
    const headers = {
      "Content-Security-Policy": [
        `sandbox ${WIDGET_SANDBOX}`,
        "default-src 'none'",
        `script-src ${from} ${origin}/widget-sdk/ 'unsafe-inline' 'unsafe-eval' blob:`,
        "worker-src blob:",
        `style-src ${from} 'unsafe-inline'`,
        `img-src ${from} data: blob:`,
        `font-src ${from} data:`,
        `media-src ${from} data: blob:`,
        `connect-src ${from}`,
        "form-action 'none'",
        "base-uri 'none'",
        `frame-ancestors ${origin}`,
      ].join("; "),
      "X-Content-Type-Options": "nosniff",
      // The address holds the key.
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), payment=(), clipboard-read=(), usb=()",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Cache-Control": "private, no-store",
    };
    if (!file) return new Response("Not found", { status: 404, headers });
    return new Response(new Uint8Array(file.bytes), {
      // Its own scripts and fonts are of another origin for it, like everything else.
      headers: { ...headers, "Content-Type": file.type, "Access-Control-Allow-Origin": "*" },
    });
  },
);
