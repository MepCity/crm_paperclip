import type { OrgContext } from "@crm/core";
import { type AccessSnapshot, getAccessSnapshot, type WayOut } from "@crm/core/access";
import { limitedAccess } from "@crm/core/compliance";

/** The rights of the person for records that are read for `own`, whoever asks for them. */
export async function channelAccess(ctx: OrgContext, own?: WayOut): Promise<AccessSnapshot> {
  const snapshot = await getAccessSnapshot(ctx);
  return own ? limitedAccess(ctx, snapshot, own) : snapshot;
}

/**
 * Whether a request came from a program and not from a page of the application. Browsers set the
 * header themselves and a page cannot forge it; a program that sends it anyway acts for the same
 * signed-in person, who sees the fields on the screen. So this keeps integrations to the rule and
 * is no barrier against that person. Over plain HTTP browsers leave the header out, except on this
 * computer; without it nothing can be told there, and the request counts as one of a page.
 */
export function fromProgram(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null) return site !== "same-origin";
  const { protocol, hostname } = new URL(process.env.APP_URL ?? "http://unknown");
  return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}
