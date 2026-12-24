import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";

/** The people somebody gets to choose from in a list of users; null for everybody. */
export async function pickableUserIds(ctx: OrgContext): Promise<ReadonlySet<string> | null> {
  const snapshot = await getAccessSnapshot(ctx);
  if (snapshot.profileKind === "administrator" || !snapshot.permissions.tools.onlyListSubordinates)
    return null;
  return new Set([snapshot.userId, ...snapshot.subordinateUserIds]);
}
