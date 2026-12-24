import { createHash } from "node:crypto";

/**
 * `body` as JSON, or 304 when the browser still holds exactly this answer. The browser may keep it
 * but has to ask before every use; the tag is a hash of what this reader gets now.
 */
export function revalidated(request: Request, body: unknown): Response {
  const json = JSON.stringify(body);
  const tag = `"${createHash("sha256").update(json).digest("base64url")}"`;
  const headers = { "Cache-Control": "private, no-cache", ETag: tag, Vary: "Cookie, X-CRM-ORG" };
  const known = request.headers.get("If-None-Match")?.split(",") ?? [];
  // A server in front that packs the answer marks the tag as weak.
  if (known.some((one) => one.trim().replace(/^W\//, "") === tag))
    return new Response(null, { status: 304, headers });
  return new Response(json, { headers: { ...headers, "Content-Type": "application/json" } });
}
