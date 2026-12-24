import { hitWithin } from "../auth/throttle";
import { clientAddress } from "../http/client-ip";
import type { OrgContext } from "../tenancy/types";

/**
 * How often AI clients may ask in a minute (ADR 0062). All of them are guesses, far above what a
 * client does by itself: it registers once, signs in once and refreshes its tokens every hour.
 */
export const MCP_LIMITS = {
  register: { address: 30, everybody: 600 },
  authorize: { address: 60, everybody: 600 },
  /** An office behind one address may have many people whose clients refresh together. */
  token: { address: 300, everybody: 3_000 },
  /** Requests of one person to the servers of an organization, by all of their clients. */
  calls: 600,
} as const;
const MINUTE_MS = 60_000;

/**
 * Counts a request to an address that anybody can ask; the seconds to wait when it is one too many.
 * Without a trusted proxy nobody knows where it comes from, so all of them share one higher limit.
 */
export function visitLimit(
  kind: "register" | "authorize" | "token",
  headers: Headers,
  now?: number,
): number {
  const address = clientAddress(headers);
  const { [address ? "address" : "everybody"]: limit } = MCP_LIMITS[kind];
  return hitWithin(`mcp-${kind}:${address ?? "*"}`, limit, MINUTE_MS, now);
}

/** The same for a request with a valid token. */
export const callLimit = ({ orgId, userId }: Pick<OrgContext, "orgId" | "userId">, now?: number) =>
  hitWithin(`mcp-calls:${orgId}:${userId}`, MCP_LIMITS.calls, MINUTE_MS, now);
