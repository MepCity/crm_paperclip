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
 * header themselves and a page cannot forge it. Everything without it counts as a program; that
 * includes the pages themselves where the application is open over plain HTTP on another computer,
 * because browsers leave the header out there. A program that sends it on purpose acts for the
 * same signed-in person, who sees the fields on the screen: it is no barrier against that person.
 */
export const fromProgram = (request: Pick<Request, "headers">): boolean =>
  request.headers.get("Sec-Fetch-Site") !== "same-origin";

/**
 * Whether a page is drawn for a browser whose own requests will then count as the application's.
 * Opening an address, a bookmark or a reload is a document navigation, whichever site it came
 * from; browsers that leave these headers out get no data with the page.
 */
export const forOwnScreen = (request: Pick<Request, "headers">): boolean =>
  !fromProgram(request) ||
  (request.headers.get("Sec-Fetch-Mode") === "navigate" &&
    request.headers.get("Sec-Fetch-Dest") === "document");
