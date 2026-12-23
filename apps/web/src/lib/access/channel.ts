import { AsyncLocalStorage } from "node:async_hooks";
import type { OrgContext } from "@crm/core";
import { type AccessSnapshot, getAccessSnapshot } from "@crm/core/access";
import { limitedAccess } from "@crm/core/compliance";
import type { Channel } from "@crm/core/compliance/model";

/** Route handlers and server actions load separate copies of this module; they share one mark. */
const shared = globalThis as { __crmChannel?: AsyncLocalStorage<Channel> };
shared.__crmChannel ??= new AsyncLocalStorage<Channel>();
const current = shared.__crmChannel;

/** Runs `work` with its record reads on a way out that can carry fewer fields (ADR 0042). */
export const throughChannel = <T>(channel: Channel, work: () => Promise<T>): Promise<T> =>
  current.run(channel, work);

/** The rights of the person, less the personal fields the ways out in use may not carry. */
export async function channelAccess(ctx: OrgContext, own?: Channel): Promise<AccessSnapshot> {
  const snapshot = await getAccessSnapshot(ctx);
  const channels = [current.getStore(), own].filter((channel) => channel !== undefined);
  return channels.length ? limitedAccess(ctx, snapshot, ...channels) : snapshot;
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
