import { listFormerMembers, listMembers, type OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";

/** The people somebody gets to choose from in a list of users; null for everybody. */
export async function pickableUserIds(ctx: OrgContext): Promise<ReadonlySet<string> | null> {
  const snapshot = await getAccessSnapshot(ctx);
  if (snapshot.profileKind === "administrator" || !snapshot.permissions.tools.onlyListSubordinates)
    return null;
  return new Set([snapshot.userId, ...snapshot.subordinateUserIds]);
}

/** The user directory available to a function running for this member. */
export async function functionUsers(ctx: OrgContext) {
  const [visible, members] = await Promise.all([pickableUserIds(ctx), listMembers(ctx)]);
  const current = members
    .filter(({ userId }) => !visible || visible.has(userId))
    .map(({ userId, name, email }) => ({ id: userId, name, email, active: true }));
  if (visible) return current;
  const former = await listFormerMembers(ctx);
  return [
    ...current,
    ...former.map(({ userId, name, email }) => ({ id: userId, name, email, active: false })),
  ];
}
