/** True when the deployment sits behind a trusted reverse proxy (`TRUST_PROXY=1|true`). */
export function isProxyTrusted(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.TRUST_PROXY?.trim().toLowerCase();
  return value === "1" || value === "true";
}

/** Carries `clientAddress` to the auth library; a value sent by the caller is removed first. */
export const CLIENT_IP_HEADER = "x-crm-client-ip";

/**
 * The address a request came from, or null when nobody trustworthy says so. Forwarding headers
 * are written by the caller unless a trusted proxy rewrites them: the last element is the one the
 * proxy itself added.
 */
export function clientAddress(
  headers: Headers,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!isProxyTrusted(env)) return null;
  const forwarded = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return forwarded ?? (headers.get("x-real-ip")?.trim() || null);
}
