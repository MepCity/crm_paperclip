import { getSession } from "@crm/core";
import { apiRoute } from "@/lib/api/server";
import { beginGoogleConnection, googleOrgCookie } from "@/server/mail/google-connection";

export const POST = apiRoute(
  async ({ ctx, request }) => {
    const headers = { "Cache-Control": "no-store" };
    try {
      const session = await getSession(request.headers);
      const input = (await request.json().catch(() => null)) as { receive?: unknown } | null;
      const url = session && (await beginGoogleConnection(ctx, session, input?.receive === true));
      if (!url) return Response.json({ code: "unavailable" }, { status: 503, headers });
      return Response.json(
        { data: { url } },
        {
          headers: { ...headers, "Set-Cookie": googleOrgCookie(ctx.orgSlug) },
        },
      );
    } catch {
      return Response.json({ code: "failed" }, { status: 500, headers });
    }
  },
  { permission: { memberOnly: "Members connect only their own mailbox." } },
);
