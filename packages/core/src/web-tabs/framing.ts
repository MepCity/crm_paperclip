import { lookup as resolveHost } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isInternalAddress } from "../automation/webhook";
import { webAddress } from "./model";

/**
 * Whether a site lets itself be shown inside our page. `unknown` when it cannot be asked: it is
 * on an internal network, it did not answer, or it answered something else.
 */
export type Framing = "allowed" | "refused" | "unknown";
export interface SiteAnswer {
  status: number;
  headers: IncomingHttpHeaders;
}
/** Null when the address may not be asked. */
export type SiteReader = (url: URL) => Promise<SiteAnswer | null>;

const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;

/** Asks for the headers of a public address only; the connection goes to the checked address. */
export const readSite: SiteReader = async (url) => {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await resolveHost(host, { all: true });
  const [first] = addresses;
  if (!first || addresses.some(({ address }) => isInternalAddress(address))) return null;
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        method: "GET",
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: "text/html" },
        lookup: (_host, options, callback) =>
          options.all ? callback(null, [first]) : callback(null, first.address, first.family),
      },
      (response) => {
        response.destroy();
        resolve({ status: response.statusCode ?? 0, headers: response.headers });
      },
    );
    request.on("error", reject);
    request.end();
  });
};

/** What the two headers say about a page of `origin` showing the one at `url`. */
export function framingOf(headers: IncomingHttpHeaders, url: URL, origin: string): Framing {
  const policies = [headers["content-security-policy"]].flat().join(",").split(/[,;]/);
  const ancestors = policies.flatMap((policy) => {
    const [name, ...sources] = policy.trim().toLowerCase().split(/\s+/);
    return name === "frame-ancestors" ? [sources] : [];
  });
  // Browsers ignore the older header when the policy names ancestors.
  if (ancestors.length)
    return ancestors.every((sources) => sources.some((source) => covers(source, url, origin)))
      ? "allowed"
      : "refused";
  const option = String(headers["x-frame-options"] ?? "")
    .toLowerCase()
    .split(",")
    .map((item) => item.trim());
  if (option.includes("deny")) return "refused";
  if (option.includes("sameorigin") && url.origin !== origin) return "refused";
  return "allowed";
}

function covers(source: string, url: URL, origin: string): boolean {
  const own = new URL(origin);
  if (source === "*") return /^https?:$/.test(own.protocol);
  if (source === "'self'") return url.origin === origin;
  if (/^https?:$/.test(source)) return source === own.protocol;
  const [, scheme, host = "", port] =
    /^(?:(https?):\/\/)?([^/:]+)(?::(\d+|\*))?/.exec(source) ?? [];
  if (scheme && `${scheme}:` !== own.protocol && own.protocol !== "https:") return false;
  if (port && port !== "*" && port !== (own.port || (own.protocol === "https:" ? "443" : "80")))
    return false;
  if (!port && own.port) return false;
  return host.startsWith("*.") ? own.hostname.endsWith(host.slice(1)) : host === own.hostname;
}

/** Follows redirects, each checked like the first address. Never throws. */
export async function siteFraming(
  address: string,
  origin: string,
  read: SiteReader = readSite,
): Promise<Framing> {
  try {
    let url = webAddress(address);
    for (let step = 0; url && step <= MAX_REDIRECTS; step++) {
      const answer = await read(url);
      if (!answer) return "unknown";
      const { location } = answer.headers;
      if (answer.status < 300 || answer.status >= 400 || !location)
        return framingOf(answer.headers, url, origin);
      url = webAddress(new URL(location, url).href);
    }
  } catch {
    // No answer says nothing about frames; the person still gets the page to try.
  }
  return "unknown";
}
