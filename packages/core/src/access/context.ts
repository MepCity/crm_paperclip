import { insideOrgTransaction, type OrgContext, withOrg } from "../tenancy";
import { currentChannels } from "./channel";
import { loadAccessSnapshot as load, type SnapshotCache } from "./store";
import type { AccessSnapshot } from "./types";

/**
 * Access snapshot of the signed-in user (cached by organisation, user and version). On a way out
 * of the application it lacks what may not leave that way, so nobody who asks for it can forget.
 */
export async function getAccessSnapshot(
  ctx: OrgContext,
  cache?: SnapshotCache,
): Promise<AccessSnapshot> {
  const snapshot = await load(ctx, { withOrg, cache, skipCacheWrite: insideOrgTransaction() });
  const channels = currentChannels();
  if (!channels.size) return snapshot;
  // The limits read records, and records are read with a snapshot: not a static import.
  const { limitedAccess } = await import("../compliance/limits");
  return limitedAccess(ctx, snapshot, ...channels);
}

/**
 * The records that must not leave the way the work goes, for lists that keep names of their own
 * beside the records. Empty inside the application.
 */
export async function keptRecords(ctx: OrgContext): Promise<{ module: string; id: string }[]> {
  if (!currentChannels().size) return [];
  const { held } = await getAccessSnapshot(ctx);
  return [...(held ?? [])].flatMap(([module, ids]) => [...ids].map((id) => ({ module, id })));
}
