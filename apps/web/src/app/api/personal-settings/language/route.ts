import { getSession } from "@crm/core";
import { resolveLanguage, supportedLanguage } from "@/i18n/resolve-language";
import { exemptRoute } from "@/lib/access/route-permission";
import { persistLanguage, readSavedLanguage } from "@/server/personal-settings/language";
import { isValidOrigin } from "@/server/personal-settings/origin";

export const GET = exemptRoute(
  "memberOnly",
  "Per-user language preference; needs a session but no organization.",
  async (request: Request) => {
    const session = await getSession(request.headers);
    if (!session) return Response.json({ code: "UNAUTHENTICATED" }, { status: 401 });
    return Response.json(
      { language: resolveLanguage(await readSavedLanguage(session.user.id)) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
);

export const PUT = exemptRoute(
  "memberOnly",
  "Per-user language preference; needs a session but no organization.",
  async (request: Request) => {
    if (!isValidOrigin(request)) return Response.json({ code: "INVALID_ORIGIN" }, { status: 403 });
    const session = await getSession(request.headers);
    if (!session) return Response.json({ code: "UNAUTHENTICATED" }, { status: 401 });
    const body: unknown = await request.json().catch(() => null);
    if (
      !body ||
      typeof body !== "object" ||
      Object.keys(body).some((key) => key !== "language") ||
      !supportedLanguage((body as { language?: unknown }).language)
    )
      return Response.json({ code: "INVALID_LANGUAGE" }, { status: 400 });
    const language = supportedLanguage((body as { language: unknown }).language);
    if (!language) return Response.json({ code: "INVALID_LANGUAGE" }, { status: 400 });
    try {
      await persistLanguage(session.user.id, language);
    } catch {
      return Response.json({ code: "SAVE_FAILED" }, { status: 500 });
    }
    return Response.json({ language }, { headers: { "Cache-Control": "private, no-store" } });
  },
);
