import { exemptRoute } from "@/lib/access/route-permission";
import { WIDGET_SDK } from "@/modules/client-code/widget-sdk";

export const dynamic = "force-static";

export const GET = exemptRoute(
  "public",
  "The same few lines for everybody; widgets on other sites load them without a session.",
  () =>
    new Response(WIDGET_SDK, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      },
    }),
);
