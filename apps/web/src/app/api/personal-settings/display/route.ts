import { getSession } from "@crm/core";
import { exemptRoute } from "@/lib/access/route-permission";
import { parseDisplayPatch } from "@/lib/display/model";
import { loadDisplaySettings, saveDisplaySettings } from "@/server/personal-settings/display";
import { isValidOrigin } from "@/server/personal-settings/origin";

const WHY = "Per-user look and accessibility; needs a session but no organization.";
const PRIVATE = { headers: { "Cache-Control": "private, no-store" } };

export const GET = exemptRoute("memberOnly", WHY, async (request: Request) => {
  const session = await getSession(request.headers);
  if (!session) return Response.json({ code: "UNAUTHENTICATED" }, { status: 401 });
  return Response.json(await loadDisplaySettings(session.user.id), PRIVATE);
});

/** Changes the settings that are sent and leaves the others; null returns one to the standard. */
export const PUT = exemptRoute("memberOnly", WHY, async (request: Request) => {
  if (!isValidOrigin(request)) return Response.json({ code: "INVALID_ORIGIN" }, { status: 403 });
  const session = await getSession(request.headers);
  if (!session) return Response.json({ code: "UNAUTHENTICATED" }, { status: 401 });
  const patch = parseDisplayPatch(await request.json().catch(() => null));
  if (!patch) return Response.json({ code: "INVALID_DISPLAY_SETTINGS" }, { status: 400 });
  try {
    return Response.json(await saveDisplaySettings(session.user.id, patch), PRIVATE);
  } catch {
    return Response.json({ code: "SAVE_FAILED" }, { status: 500 });
  }
});
