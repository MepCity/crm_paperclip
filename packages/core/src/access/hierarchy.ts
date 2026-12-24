import type { AccessMemberRow, AccessRoleRow } from "./types";

/**
 * Who is below whom (ADR 0056). `roles`: everybody in a role below one's own. `reporting`:
 * everybody who reports to one, directly or through others, whatever their roles are.
 */
export const HIERARCHY_KINDS = ["roles", "reporting"] as const;
export type HierarchyKind = (typeof HIERARCHY_KINDS)[number];

/**
 * Who looks after people without a manager while the reporting hierarchy is on: administrators
 * only, or also everybody in a role above theirs.
 */
export const UNMANAGED_CHOICES = ["administrators", "superiors"] as const;
export type UnmanagedPeople = (typeof UNMANAGED_CHOICES)[number];

export type HierarchySettings = { kind: HierarchyKind; unmanaged: UnmanagedPeople };
export const ROLE_HIERARCHY: HierarchySettings = { kind: "roles", unmanaged: "administrators" };

export type HierarchyPeople = {
  /** Absent stands for the role hierarchy. */
  hierarchy?: HierarchySettings;
  roles: readonly AccessRoleRow[];
  members: readonly Pick<AccessMemberRow, "userId" | "roleId" | "reportsTo">[];
};

/** Strict descendants of a role (children, grandchildren, ...): about roles, never about people. */
export function descendantRoleIds(
  roles: readonly Pick<AccessRoleRow, "id" | "parentRoleId">[],
  roleId: string,
): Set<string> {
  const children = new Map<string, string[]>();
  for (const role of roles) {
    if (role.parentRoleId === null) continue;
    const list = children.get(role.parentRoleId) ?? [];
    list.push(role.id);
    children.set(role.parentRoleId, list);
  }
  const out = new Set<string>();
  const queue = [roleId];
  while (queue.length > 0) {
    const current = queue.pop() as string;
    for (const child of children.get(current) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      queue.push(child);
    }
  }
  return out;
}

export interface PeopleTree {
  readonly settings: HierarchySettings;
  /** THE answer to "who is below this person", through every level; never the person. */
  below(userId: string): ReadonlySet<string>;
  /** The holders of a role. */
  inRole(roleId: string): readonly string[];
  /** The holders of a role and everybody below them. */
  roleAndBelow(roleId: string): ReadonlySet<string>;
  /** The colleagues in the same role who see each other's records. */
  peers(userId: string): readonly string[];
  /**
   * Who stands right above the person. `administrators`: nobody does, and administrators look
   * after the person.
   */
  managers(userId: string): readonly string[] | "administrators";
  /** The manager the person reports to; null in the role hierarchy, and for people without one. */
  managerOf(userId: string): string | null;
  /** The people above the person in the reporting lines, the nearest first. */
  chain(userId: string): readonly string[];
}

const NOBODY: ReadonlySet<string> = new Set();
const trees = new WeakMap<object, { from: HierarchyPeople; tree: PeopleTree }>();

/** The tree of an organization; asked again about the same rows it is not built again. */
export function peopleTree(people: HierarchyPeople): PeopleTree {
  const known = trees.get(people.members);
  if (known && known.from.roles === people.roles && known.from.hierarchy === people.hierarchy)
    return known.tree;
  const tree = buildTree(people);
  trees.set(people.members, { from: people, tree });
  return tree;
}

function buildTree({ hierarchy: settings = ROLE_HIERARCHY, roles, members }: HierarchyPeople) {
  const reporting = settings.kind === "reporting";
  const roleOf = new Map<string, string>();
  const byRole = new Map<string, string[]>();
  for (const { userId, roleId } of members) {
    roleOf.set(userId, roleId);
    const list = byRole.get(roleId);
    if (list) list.push(userId);
    else byRole.set(roleId, [userId]);
  }
  const managerOf = new Map<string, string>();
  const reports = new Map<string, string[]>();
  if (reporting)
    for (const { userId, reportsTo } of members) {
      if (!reportsTo || !roleOf.has(reportsTo)) continue;
      managerOf.set(userId, reportsTo);
      const list = reports.get(reportsTo);
      if (list) list.push(userId);
      else reports.set(reportsTo, [userId]);
    }
  const inRole = (roleId: string): readonly string[] => byRole.get(roleId) ?? [];

  const kept = <T>(work: (key: string) => T) => {
    const known = new Map<string, T>();
    return (key: string): T => {
      let value = known.get(key);
      if (value === undefined) {
        value = work(key);
        known.set(key, value);
      }
      return value;
    };
  };
  const peopleBelowRole = kept((roleId) =>
    [...descendantRoleIds(roles, roleId)].flatMap((id) => inRole(id)),
  );
  /** People without a manager whom the holders of a role look after. */
  const unmanagedBelowRole = kept((roleId) =>
    reporting && settings.unmanaged === "superiors"
      ? peopleBelowRole(roleId).filter((id) => !managerOf.has(id))
      : [],
  );

  const chain = (userId: string): string[] => {
    const above = new Set([userId]);
    for (let id = managerOf.get(userId); id && !above.has(id); id = managerOf.get(id))
      above.add(id);
    above.delete(userId);
    return [...above];
  };
  const below = kept((userId): ReadonlySet<string> => {
    const roleId = roleOf.get(userId);
    if (roleId === undefined) return NOBODY;
    if (!reporting) return new Set(peopleBelowRole(roleId));
    // Nobody looks after their own manager, whichever roles the two have.
    const seen = new Set([userId, ...chain(userId)]);
    const roots = [...seen];
    const roleSeen = new Set<string>();
    const queue = [userId];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      const role = roleOf.get(id) as string;
      const looked = roleSeen.has(role) ? [] : unmanagedBelowRole(role);
      roleSeen.add(role);
      for (const next of [...(reports.get(id) ?? []), ...looked]) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    for (const id of roots) seen.delete(id);
    return seen;
  });

  return {
    settings,
    below,
    inRole,
    roleAndBelow: kept((roleId): ReadonlySet<string> => {
      const all = new Set(inRole(roleId));
      if (!reporting) for (const id of peopleBelowRole(roleId)) all.add(id);
      else {
        for (const id of inRole(roleId)) for (const other of below(id)) all.add(other);
        // Those a role looks after belong to it while nobody holds it as well.
        if (!inRole(roleId).length)
          for (const id of unmanagedBelowRole(roleId)) {
            all.add(id);
            for (const other of below(id)) all.add(other);
          }
      }
      return all;
    }),
    // The lines between people replace the roles, and with them what a role shares inside.
    peers(userId) {
      const roleId = roleOf.get(userId);
      if (reporting || !roles.find(({ id }) => id === roleId)?.shareWithPeers) return [];
      return inRole(roleId as string).filter((id) => id !== userId);
    },
    managers(userId) {
      const manager = managerOf.get(userId);
      if (manager) return [manager];
      if (reporting && settings.unmanaged === "administrators") return "administrators";
      const parentOf = (roleId: string | undefined | null) =>
        roles.find(({ id }) => id === roleId)?.parentRoleId;
      let parent = parentOf(roleOf.get(userId));
      if (!reporting) return parent ? inRole(parent) : [];
      // The nearest people above, but nobody who reports to the person.
      const free = (roleId: string) => inRole(roleId).filter((id) => !chain(id).includes(userId));
      while (parent && !free(parent).length) parent = parentOf(parent);
      return parent ? free(parent) : [];
    },
    managerOf: (userId) => managerOf.get(userId) ?? null,
    chain,
  } satisfies PeopleTree;
}

/** Whether `userId` would stand above themselves by reporting to `managerId`. */
export function wouldCircle(
  members: HierarchyPeople["members"],
  userId: string,
  managerId: string,
): boolean {
  const lines = new Map(members.map((row) => [row.userId, row.reportsTo ?? null]));
  const seen = new Set<string>();
  for (let id: string | null | undefined = managerId; id && !seen.has(id); id = lines.get(id)) {
    if (id === userId) return true;
    seen.add(id);
  }
  return false;
}
