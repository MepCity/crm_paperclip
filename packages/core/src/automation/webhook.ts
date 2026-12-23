import { lookup as resolveHost } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

export class BlockedAddressError extends Error {
  override name = "BlockedAddressError";
}

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(network, prefix, "ipv4");
// Only 2000::/3 is public IPv6; the ranges inside it that reach IPv4 or nothing are listed too.
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  blocked.addSubnet(network, prefix, "ipv6");

/** Whether an address belongs to this machine, a private network or no network at all. */
export function isInternalAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) return !publicV6.check(address, "ipv6") || blocked.check(address, "ipv6");
  return true;
}

export interface WebhookRequest {
  method: "POST" | "PUT" | "GET" | "DELETE";
  url: string;
  payload: Readonly<Record<string, unknown>>;
}
export type WebhookSender = (request: WebhookRequest) => Promise<{ status: number }>;

const TIMEOUT_MS = 10_000;

/**
 * Sends one call. The name is resolved once, every address it has must be public, and the
 * connection goes to the checked address, so a name that answers differently later cannot reach
 * the internal network. Redirects are not followed and the answer's body is not read.
 */
export const sendWebhook: WebhookSender = async ({ method, url, payload }) => {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:")
    throw new BlockedAddressError("Only http and https addresses can be called.");
  if (target.username || target.password)
    throw new BlockedAddressError("The address must not contain a user name.");
  const host = target.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await resolveHost(host, { all: true });
  const [first] = addresses;
  if (!first || addresses.some(({ address }) => isInternalAddress(address)))
    throw new BlockedAddressError("The address belongs to an internal network.");
  const inAddress = method === "GET" || method === "DELETE";
  const body = inAddress ? undefined : JSON.stringify(payload);
  if (inAddress)
    for (const [name, value] of Object.entries(payload))
      target.searchParams.set(name, typeof value === "string" ? value : JSON.stringify(value));
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = send(
      target,
      {
        method,
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: body
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
          : {},
        lookup: (_host, options, callback) =>
          options.all ? callback(null, [first]) : callback(null, first.address, first.family),
      },
      (response) => {
        response.destroy();
        resolve({ status: response.statusCode ?? 0 });
      },
    );
    request.on("error", reject);
    request.end(body);
  });
};
