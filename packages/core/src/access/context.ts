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
