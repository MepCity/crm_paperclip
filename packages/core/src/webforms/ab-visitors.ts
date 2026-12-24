import { createHmac } from "node:crypto";
import { clientAddress } from "../http/client-ip";

/** Who takes part in an A/B test and what they see (ADR 0060). Nothing here is stored. */

/** Programs that open pages without a person in front of them. */
const PROGRAMS =
  /(?<!cu)bot\b|bot[/;_-]|crawl|spider|slurp|headless|bingpreview|linkpreview|uripreview|lighthouse|facebookexternalhit|embedly|curl|wget|python|java\/|go-http|okhttp|axios|node-fetch|libwww|phantom|puppeteer/i;

export const isProgram = (headers: Headers): boolean => {
  const agent = headers.get("user-agent")?.trim();
  return (
    !agent ||
    PROGRAMS.test(agent) ||
    // The browser fetches a page the person may never open.
    /prefetch|prerender/i.test(headers.get("sec-purpose") ?? headers.get("purpose") ?? "")
  );
};

/** Whether the form is shown inside another page. A direct visit always gets the original. */
export function isEmbedded(request: Request): boolean {
  const target = request.headers.get("sec-fetch-dest");
  if (target) return target === "iframe" || target === "frame" || target === "embed";
  // Browsers leave the header out on plain http; then the page that asked is all there is.
  try {
    return new URL(request.headers.get("referer") ?? "").host !== request.headers.get("host");
  } catch {
    return false;
  }
}

/** A visitor whose browser keeps no cookies, as far as network and browser tell them apart. */
export function unnamedVisitor(headers: Headers): string | null {
  const address = clientAddress(headers);
  // Without an address everybody would be the same visitor.
  if (!address) return null;
  return ["net", address, headers.get("user-agent"), headers.get("accept-language")].join("\n");
}

const digest = (secret: string, purpose: string, visitor: string) =>
  createHmac("sha256", secret).update(`${purpose}\n${visitor}`).digest();
/** An even number in [0, 1) that is always the same for the same visitor and test. */
const chance = (secret: string, purpose: string, visitor: string) =>
  digest(secret, purpose, visitor).readUIntBE(0, 6) / 2 ** 48;

export const visitorMark = (secret: string, visitor: string): string =>
  digest(secret, "mark", visitor).toString("base64url");

/** What this visitor sees for as long as the test runs; null for those who do not take part. */
export function chooseVariant<T extends { share: number }>(
  test: { secret: string; samplePercent: number; variants: readonly T[] },
  visitor: string,
): T | null {
  if (chance(test.secret, "sample", visitor) * 100 >= test.samplePercent) return null;
  let left = chance(test.secret, "variant", visitor) * 100;
  for (const variant of test.variants) {
    left -= variant.share;
    if (left < 0) return variant;
  }
  return null;
}
