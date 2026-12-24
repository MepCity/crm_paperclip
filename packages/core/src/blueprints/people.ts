import { buildAccessSnapshot } from "../access/evaluate";
import { resolveGroupUsers } from "../access/groups";
import { loadAccessData } from "../access/store";
import type { AccessData, AccessSnapshot } from "../access/types";
import { moduleViewAllowed } from "../records/access-policy";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { TransitionOwner } from "./model";

/** What decides whether somebody may take a transition. */
export interface Performer {
  userId: string;
  administrator: boolean;
  /** Own ids: the user, the role, and the groups the user is in. */
  own: { roleId: string; groups: ReadonlySet<string> };
  /** The same for everybody below the user in the role hierarchy. */
  below: {
    users: ReadonlySet<string>;
    roles: ReadonlySet<string>;
    groups: ReadonlySet<string>;
  };
  snapshot: AccessSnapshot;
}

export const loadPerformer = async (ctx: OrgContext): Promise<Performer> =>
  performerOf(await withOrg(ctx, (tx) => loadAccessData(tx, ctx.orgId, ctx.userId)));

export function performerOf(data: AccessData): Performer {
  const snapshot = buildAccessSnapshot(data);
  const usersByRole = new Map<string, string[]>();
  for (const { roleId, userId } of data.members)
    usersByRole.set(roleId, [...(usersByRole.get(roleId) ?? []), userId]);
  const below = snapshot.subordinateUserIds;
  const groups = [...new Set(data.groupMembers.map(({ groupId }) => groupId))].map((id) => ({
    id,
    users: resolveGroupUsers(id, data.groupMembers, data.roles, usersByRole, data.territories),
  }));
  const groupsOf = (test: (userId: string) => boolean) =>
    new Set(groups.filter(({ users }) => [...users].some(test)).map(({ id }) => id));
  return {
    userId: data.userId,
    administrator: snapshot.profileKind === "administrator",
    own: { roleId: snapshot.roleId, groups: groupsOf((id) => id === data.userId) },
    below: {
      users: below,
      roles: new Set(
        data.members.filter(({ userId }) => below.has(userId)).map(({ roleId }) => roleId),
      ),
      groups: groupsOf((id) => below.has(id)),
    },
    snapshot,
  };
}

/** Whether the transition is this person's own work. */
export function ownsTransition(
  { userId, own }: Performer,
  owners: readonly TransitionOwner[],
  recordOwner: string | null,
): boolean {
  return owners.some((owner) => {
    if (owner.kind === "record_owner") return recordOwner === userId;
    if (owner.kind === "user") return owner.id === userId;
    return owner.kind === "role" ? own.roleId === owner.id : own.groups.has(owner.id);
  });
}

/** Owners, everybody above an owner in the role hierarchy, and administrators. */
export function mayTake(
  performer: Performer,
  owners: readonly TransitionOwner[],
  recordOwner: string | null,
): boolean {
  if (performer.administrator || ownsTransition(performer, owners, recordOwner)) return true;
  const { below } = performer;
  return owners.some((owner) => {
    if (owner.kind === "record_owner") return recordOwner !== null && below.users.has(recordOwner);
    if (owner.kind === "user") return below.users.has(owner.id);
    return owner.kind === "role" ? below.roles.has(owner.id) : below.groups.has(owner.id);
  });
}

/**
 * The access a transition is taken with. Its owner may take it on a record they could not edit
 * otherwise, and the state field moves even when their profile only reads it. Everything else,
 * the profile's modules and hidden fields included, stays as it is.
 */
export function transitionAccess(
  snapshot: AccessSnapshot,
  module: string,
  field: string,
): AccessSnapshot {
  const own = new Map(snapshot.fieldAccess.get(module));
  if (own.get(field) === "read_only") own.delete(field);
  const level = snapshot.defaults.get(module);
  // In a team module a transition reaches no further than the module's own profile (ADR 0046).
  const lends = !snapshot.teamModules?.has(module) || (level ?? "none") !== "none";
  return {
    ...snapshot,
    fieldAccess: new Map(snapshot.fieldAccess).set(module, own),
    defaults: new Map(snapshot.defaults).set(
      module,
      level === "read_write_delete" || !lends ? (level ?? "none") : "read_write",
    ),
  };
}

export const canSeeModule = ({ snapshot }: Performer, module: string) =>
  moduleViewAllowed(snapshot, module);
