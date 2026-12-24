import { randomUUID } from "node:crypto";
import {
  AB_GRACE_MS,
  abToken,
  chooseVariant,
  isEmbedded,
  isProgram,
  mapVersion,
  type RenderTokenPayload,
  type ResolvedPublicForm,
  runningAbTest,
  unnamedVisitor,
  type WebformVersion,
} from "@crm/core/webforms";

/** Set on the second request of a visit: the browser had its chance to send the cookie back. */
const ASKED = "_ab";

/**
 * Cookies of a page inside another site need `Secure`, which browsers accept over https and on the
 * machine itself; elsewhere the cookie stays within one site.
 */
function acrossSites(url: URL): boolean {
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return true;
  try {
    return new URL(process.env.APP_URL ?? url).protocol === "https:";
  } catch {
    return url.protocol === "https:";
  }
}

/**
 * What a visitor of an embedded form sees while an A/B test runs: a version to show and count, a
 * redirect that sets the cookie, or null for the form as it is.
 */
export async function abVisit(
  request: Request,
  resolved: ResolvedPublicForm,
): Promise<Response | { version: WebformVersion; ab: RenderTokenPayload["ab"] } | null> {
  if (!isEmbedded(request) || isProgram(request.headers)) return null;
  const test = await runningAbTest(resolved.orgId, resolved.form.id);
  if (!test) return null;

  const url = new URL(request.url);
  const name = `ab_${test.id.slice(-12)}`;
  const kept = new RegExp(`(?:^|;\\s*)${name}=([0-9a-f-]{36})(?:;|$)`).exec(
    request.headers.get("cookie") ?? "",
  )?.[1];
  if (!kept && !url.searchParams.has(ASKED)) {
    const age = Math.ceil((test.endAt.getTime() - Date.now() + AB_GRACE_MS) / 1000);
    const query = new URLSearchParams(url.searchParams);
    query.set(ASKED, "1");
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.pathname}?${query}`,
        "Set-Cookie": `${name}=${randomUUID()}; Path=/f; Max-Age=${age}; HttpOnly; ${
          acrossSites(url) ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax"
        }`,
        "Cache-Control": "no-store, max-age=0",
      },
    });
  }
  const visitor = kept ?? unnamedVisitor(request.headers);
  const variant = visitor && chooseVariant(test, visitor);
  if (!visitor || !variant) return null;
  return { version: mapVersion(variant.version), ab: abToken(test, variant.id, visitor) };
}
