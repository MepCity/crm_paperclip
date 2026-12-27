import { getSession, requireOrgContext } from "@crm/core";
import { exemptRoute } from "@/lib/access/route-permission";
import { personalEmailSettingsPath } from "@/modules/email-settings/port";
import {
  completeGoogleConnection,
  type GoogleCallbackResult,
  googleCallbackOrg,
} from "@/server/mail/google-connection";

export const dynamic = "force-dynamic";

async function callback(request: Request) {
  const slug = googleCallbackOrg(request.headers);
  let location = "/crm";
  if (slug) {
    let result: GoogleCallbackResult = "invalid";
    try {
      const session = await getSession(request.headers);
      if (session) {
        const ctx = await requireOrgContext(request.headers, slug);
        if (ctx.userId === session.user.id) {
          result = await completeGoogleConnection(
            ctx,
            session.sessionId,
            new URL(request.url).searchParams,
          );
        }
      }
    } catch {
      // The session or membership can end during consent.
    }
    location = `${personalEmailSettingsPath(slug)}?connection=${result}`;
  }
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

export const GET = exemptRoute(
  "public",
  "The state of the member's own attempt, bound to the session, is the proof.",
  callback,
);
