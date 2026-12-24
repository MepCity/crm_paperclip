import { sql } from "drizzle-orm";
import { resolveGroupUsers } from "../access/groups";
import { peopleTree } from "../access/hierarchy";
import { loadPeople, loadTerritories } from "../access/store";
import type { AccessGroupMemberRow, GroupMemberKind } from "../access/types";
import type { Transaction } from "../tenancy/types";
import { isUuid, rowsOf } from "./shared";

/** Resolves approver groups and the record owner's manager (ADR 0017 access data). */
export interface ApproverDirectory {
  /** Users who hold one of these organisation roles. */
  roleMembers(tx: Transaction, orgId: string, roleIds: readonly string[]): Promise<string[]>;
  groupMembers(tx: Transaction, orgId: string, groupIds: readonly string[]): Promise<string[]>;
  ownerManagers(tx: Transaction, orgId: string, ownerId: string | null): Promise<string[]>;
}

/** The tree of today's members. */
const treeOf = async (tx: Transaction, orgId: string) => peopleTree(await loadPeople(tx, orgId));

const administrators = async (tx: Transaction, orgId: string): Promise<string[]> =>
  rowsOf(
    await tx.execute(
      sql`SELECT a.user_id FROM member_access a JOIN access_profiles p
            ON p.organization_id = a.organization_id AND p.id = a.profile_id
          WHERE a.organization_id = ${orgId} AND p.kind = 'administrator' ORDER BY a.user_id`,
    ),
  ).map((row) => String(row.user_id));

/**
 * The directory backed by the organisation's roles and groups. Group members are resolved
 * through nested groups and roles (with subordinates). The owner's manager is every user in the
 * parent role of the owner's role or, in the reporting hierarchy, the person the owner reports to;
 * administrators stand in for the manager of people they look after. An unknown group or a
 * top-level owner yields no approver, and the approval service keeps such a request pending
 * instead of approving it.
 */
export const accessApproverDirectory: ApproverDirectory = {
  async roleMembers(tx, orgId, roleIds) {
    const ids = new Set(roleIds.filter(isUuid).map((id) => id.toLowerCase()));
    if (ids.size === 0) return [];
    const tree = await treeOf(tx, orgId);
    return [...ids].flatMap((id) => tree.inRole(id));
  },
  async groupMembers(tx, orgId, groupIds) {
    const ids = groupIds.filter(isUuid);
    if (ids.length === 0) return [];
    const groupMembers: AccessGroupMemberRow[] = rowsOf(
      await tx.execute(
        sql`SELECT group_id, member_kind, member_id FROM access_group_members
            WHERE organization_id = ${orgId}`,
      ),
    ).map((row) => ({
      groupId: String(row.group_id),
      kind: row.member_kind as GroupMemberKind,
      memberId: String(row.member_id),
    }));
    const people = await loadPeople(tx, orgId);
    const tree = peopleTree(people);
    const territories = groupMembers.some(({ kind }) => kind.startsWith("territory"))
      ? await loadTerritories(tx, orgId)
      : [];
    const members = new Set(people.members.map(({ userId }) => userId));
    const users = new Set<string>();
    for (const id of ids)
      for (const user of resolveGroupUsers(id, groupMembers, tree, territories))
        if (members.has(user)) users.add(user);
    return [...users];
  },
  async ownerManagers(tx, orgId, ownerId) {
    if (!ownerId || !isUuid(ownerId)) return [];
    const id = ownerId.toLowerCase();
    const managers = (await treeOf(tx, orgId)).managers(id);
    return managers === "administrators"
      ? (await administrators(tx, orgId)).filter((other) => other !== id)
      : [...managers];
  },
};
