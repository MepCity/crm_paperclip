import { hitWithin } from "../auth/throttle";
import { clientAddress } from "../http/client-ip";
import type { OrgContext } from "../tenancy/types";

/**
 * How often AI clients may ask in a minute (ADR 0062). All of them are guesses, far above what a
 * client does by itself: it registers once, signs in once and refreshes its tokens every hour.
 */
export const MCP_LIMITS = {
  /** Of one address. */
  register: 30,
  authorize: 60,
  /** An office behind one address may have many people whose clients refresh together. */
  token: 300,
  /** Consents of one person in an organization: each stores a connection that may never be used. */
  consent: 30,
  /** Refreshes of one connection: a used token stays stored until it runs out. */
  connection: 60,
  /** Requests of one person to the servers of an organization, by all of their clients. */
  calls: 600,
} as const;
const MINUTE_MS = 60_000;

/**
 * Counts a request to an address that anybody can ask; the seconds to wait when it is one too many.
 * Without a trusted proxy nobody knows where it comes from. Then nothing is counted, as at the
 * sign-in: a limit that all of them share would let one stranger keep everybody else out.
 */
export function visitLimit(
  kind: "register" | "authorize" | "token",
  headers: Headers,
  now?: number,
): number {
  const address = clientAddress(headers);
  return address ? hitWithin(`mcp-${kind}:${address}`, MCP_LIMITS[kind], MINUTE_MS, now) : 0;
}

/** The same for new tokens of a connection, wherever its client asks from. */
export const connectionLimit = (grantId: string, now?: number) =>
  hitWithin(`mcp-connection:${grantId}`, MCP_LIMITS.connection, MINUTE_MS, now);

/** The same for connections a person agrees to. It is theirs alone, so it keeps nobody else out. */
export const consentLimit = (
  { orgId, userId }: Pick<OrgContext, "orgId" | "userId">,
  now?: number,
) => hitWithin(`mcp-consent:${orgId}:${userId}`, MCP_LIMITS.consent, MINUTE_MS, now);

/** The same for a request with a valid token. */
export const callLimit = ({ orgId, userId }: Pick<OrgContext, "orgId" | "userId">, now?: number) =>
  hitWithin(`mcp-calls:${orgId}:${userId}`, MCP_LIMITS.calls, MINUTE_MS, now);
