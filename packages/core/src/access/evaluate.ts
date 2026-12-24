import { isInAudience } from "../audience/model";
import { ForbiddenError } from "../errors";
import { masksFor } from "../masking/access";
import { actingManager, territoriesAbove } from "../records/territories";
import { MANAGED_SYSTEM_FIELDS, type ModuleApiName, type ProfilePermissions } from "./catalogue";
import { descendantRoleIds, resolveGroupUsers } from "./groups";
import {
  opensModule,
  TEAM_ACTIONS,
  type TeamAction,
  type TeamModuleAccess,
  type TeamProfile,
} from "./team-model";
import {
  ACCESS_LEVELS,
  type AccessData,
  type AccessLevel,
  type AccessSnapshot,
  type AccessTeamModuleRow,
  type AccessTerritoryRow,
  type DefaultAccess,
  type FieldAccessMode,
  type ModuleAction,
  type RecordOperation,
  type SubjectKind,
} from "./types";

const rank = (level: AccessLevel): number => ACCESS_LEVELS.indexOf(level);

export function maxLevel(a: AccessLevel, b: AccessLevel): AccessLevel {
  return rank(a) >= rank(b) ? a : b;
}

export function defaultToLevel(value: DefaultAccess): AccessLevel {
  switch (value) {
    case "private":
      return "none";
    case "public_read":
      return "read";
    case "public_read_write":
      return "read_write";
    case "public_read_write_delete":
      return "read_write_delete";
  }
}

/** Does `have` satisfy what `operation` needs? read -> R, edit -> RW, delete -> RWD. */
export function levelAllows(have: AccessLevel, operation: RecordOperation): boolean {
  const need: AccessLevel =
    operation === "read" ? "read" : operation === "edit" ? "read_write" : "read_write_delete";
  return rank(have) >= rank(need);
}

/** 4.1 Profile gate. Module actions other than view also require view. */
export function can(snapshot: AccessSnapshot, module: string, action: ModuleAction): boolean {
  if (snapshot.profileKind === "administrator") return true;
  const entry = (snapshot.permissions.modules as Record<string, Record<ModuleAction, boolean>>)[
    module
  ];
  if (!entry) return false;
  if (action === "view") return entry.view;
  return entry.view && entry[action];
}

/** Throws `permission_denied` (403) when the profile does not allow the action. */
export function assertCan(snapshot: AccessSnapshot, module: string, action: ModuleAction): void {
  if (!can(snapshot, module, action)) throw new ForbiddenError(undefined, "permission_denied");
}

/**
 * What the viewer may do with the value of a field. A field they only see the mask of counts as
 * hidden here, so whoever asks before handing out or using a value is safe without knowing of
 * masks. `permittedAccess` tells whether the field itself may be shown.
 */
export function fieldAccess(
  snapshot: AccessSnapshot,
  module: string,
  field: string,
): FieldAccessMode {
  return snapshot.masks?.get(module)?.get(field)?.open === false
    ? "hidden"
    : permittedAccess(snapshot, module, field);
}

/** 4.2 Field security. Administrator is fixed read_write; managed system fields are never hidden. */
export function permittedAccess(
  snapshot: Pick<AccessSnapshot, "withheld" | "profileKind" | "fieldAccess">,
  module: string,
  field: string,
): FieldAccessMode {
  if (snapshot.withheld?.get(module)?.has(field)) return "hidden";
  if (snapshot.profileKind === "administrator") return "read_write";
  const stored = snapshot.fieldAccess.get(module)?.get(field) ?? "read_write";
  if (stored === "hidden" && MANAGED_SYSTEM_FIELDS.includes(field)) return "read_only";
  return stored;
}

/** Throws `field_forbidden` (403) unless the field may be used for `use`. */
export function assertFieldUsable(
  snapshot: AccessSnapshot,
  module: string,
  field: string,
  use: "read" | "write",
): void {
  const mode = fieldAccess(snapshot, module, field);
  if (mode === "hidden" || (use === "write" && mode === "read_only")) {
    throw new ForbiddenError(undefined, "field_forbidden");
  }
}

/** 4.3 level 3: the level the viewer gets on records owned by `ownerId`. */
export function ownerLevels(
  snapshot: AccessSnapshot,
  module: string,
): ReadonlyMap<string, AccessLevel> {
  return snapshot.ownerLevels.get(module) ?? new Map();
}

/** A team module the person does not open: not even their own records are reached through it. */
export function isClosedTeamModule(
  snapshot: Pick<AccessSnapshot, "profileKind" | "teamModules">,
  module: string,
): boolean {
  const team = snapshot.teamModules?.get(module);
  return team !== undefined && !team.requests && !opensModule(team.profile);
}

/** The team modules a person does not open, for lists that keep a module name with each row. */
export const closedTeamModules = (snapshot: AccessSnapshot): string[] =>
  [...(snapshot.teamModules?.keys() ?? [])].filter((module) =>
    isClosedTeamModule(snapshot, module),
  );

/**
 * 4.3 Record access level: the maximum of view-all/modify-all, ownership, hierarchy/peers/rules
 * and the module default. Child modules pass the parent's level through {@link childRecordLevel}.
 */
export function recordLevel(
  snapshot: AccessSnapshot,
  module: string,
  ownerId: string | null | undefined,
  /** The territories the record is in. They can only add to what its owner gives. */
  territoryIds: readonly string[] = [],
  /** What the record itself gives the viewer, such as a place in the team of a deal (ADR 0049). */
  granted: AccessLevel = "none",
): AccessLevel {
  if (snapshot.profileKind === "administrator") return "read_write_delete";
  if (isClosedTeamModule(snapshot, module)) return "none";
  const admin = snapshot.permissions.admin;
  const m = module as ModuleApiName;
  if (admin.modifyAllRecords.includes(m)) return "read_write_delete";
  let level = maxLevel(granted, admin.viewAllRecords.includes(m) ? "read" : "none");
  if (ownerId) {
    if (ownerId === snapshot.userId) return "read_write_delete";
    level = maxLevel(level, ownerLevels(snapshot, module).get(ownerId) ?? "none");
  }
  for (const id of territoryIds)
    level = maxLevel(level, snapshot.territoryLevels?.get(id) ?? "none");
  return maxLevel(level, snapshot.defaults.get(module) ?? "none");
}

/**
 * 4.3 item 5: Notes/Attachments/line items follow the parent level; an author keeps RWD on
 * their own note when the parent is at least readable.
 */
export function childRecordLevel(parentLevel: AccessLevel, isAuthor: boolean): AccessLevel {
  return isAuthor && parentLevel !== "none" ? "read_write_delete" : parentLevel;
}

/** Profile gate AND record level (§1): neither alone grants anything. */
export function canOnRecord(
  snapshot: AccessSnapshot,
  module: string,
  action: Exclude<ModuleAction, "create">,
  ownerId: string | null | undefined,
  territoryIds?: readonly string[],
  granted?: AccessLevel,
): boolean {
  const op: RecordOperation = action === "view" ? "read" : action === "edit" ? "edit" : "delete";
  return (
    can(snapshot, module, action) &&
    levelAllows(recordLevel(snapshot, module, ownerId, territoryIds, granted), op)
  );
}

/**
 * Owner ids visible with at least `operation` for a module: input of the query predicate
 * `default >= R OR Owner IN (...)` (ADR 0017 §6). `null` means "everything" (view-all /
 * modify-all / administrator / default is enough).
 */
export function visibleOwnerIds(
  snapshot: AccessSnapshot,
  module: string,
  operation: RecordOperation = "read",
): { all: true } | { all: false; owners: string[] } {
  if (snapshot.profileKind === "administrator") return { all: true };
  if (isClosedTeamModule(snapshot, module)) return { all: false, owners: [] };
  const admin = snapshot.permissions.admin;
  const m = module as ModuleApiName;
  if (admin.modifyAllRecords.includes(m)) return { all: true };
  if (operation === "read" && admin.viewAllRecords.includes(m)) return { all: true };
  if (levelAllows(snapshot.defaults.get(module) ?? "none", operation)) return { all: true };
  const owners = [snapshot.userId];
  for (const [owner, level] of ownerLevels(snapshot, module)) {
    if (levelAllows(level, operation)) owners.push(owner);
  }
  return { all: false, owners: [...new Set(owners)] };
}

function subjectUsers(
  kind: SubjectKind,
  id: string,
  data: AccessData,
  usersByRole: ReadonlyMap<string, readonly string[]>,
  memo: Map<string, Set<string>>,
): Set<string> {
  const key = `${kind}:${id}`;
  const cached = memo.get(key);
  if (cached) return cached;
  const resolved = resolveSubject(kind, id, data, usersByRole);
  memo.set(key, resolved);
  return resolved;
}

function resolveSubject(
  kind: SubjectKind,
  id: string,
  data: AccessData,
  usersByRole: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  if (kind === "group")
    return resolveGroupUsers(id, data.groupMembers, data.roles, usersByRole, data.territories);
  const users = new Set(usersByRole.get(id) ?? []);
  if (kind === "role_and_subordinates") {
    for (const r of descendantRoleIds(data.roles, id)) {
      for (const u of usersByRole.get(r) ?? []) users.add(u);
    }
  }
  return users;
}

/**
 * What territories give the viewer (ADR 0040): everybody in one its permission, its manager at
 * least read and write, and the people of the territories above it read. The manager above runs a
 * territory without one.
 */
function territoryRights(
  data: AccessData,
): Pick<AccessSnapshot, "territoryLevels" | "managedTerritoryIds"> {
  if (!data.territories?.length) return {};
  const members = new Set(data.members.map(({ userId }) => userId));
  if (!members.has(data.userId)) return {};
  const nodes = new Map(data.territories.map((territory) => [territory.id, territory]));
  const levels = new Map<string, AccessLevel>();
  const managed = new Set<string>();
  const belongs = ({ managerId, memberIds }: AccessTerritoryRow) =>
    managerId === data.userId || memberIds.includes(data.userId);
  for (const territory of data.territories) {
    const above = territoriesAbove(nodes, territory.id);
    let level: AccessLevel = "none";
    if (belongs(territory)) level = territory.permission;
    else if (above.some(belongs)) level = "read";
    const runs = actingManager(nodes, territory.id, (id) => members.has(id)) === data.userId;
    if (runs) level = maxLevel(level, maxLevel(territory.permission, "read_write"));
    if (level !== "none") levels.set(territory.id, level);
    if (runs || above.some(({ managerId }) => managerId === data.userId)) managed.add(territory.id);
  }
  return { territoryLevels: levels, managedTerritoryIds: managed };
}

/** Pure snapshot construction (ADR 0017 §4.3 and §5). */
export function buildAccessSnapshot(data: AccessData): AccessSnapshot {
  const me = data.members.find((m) => m.userId === data.userId);
  const roleId = me?.roleId ?? "";
  const usersByRole = new Map<string, string[]>();
  for (const member of data.members) {
    const list = usersByRole.get(member.roleId) ?? [];
    list.push(member.userId);
    usersByRole.set(member.roleId, list);
  }

  const fieldAccess = new Map<string, Map<string, FieldAccessMode>>();
  for (const row of data.fieldRows) {
    const inner = fieldAccess.get(row.module) ?? new Map<string, FieldAccessMode>();
    inner.set(row.field, row.access);
    fieldAccess.set(row.module, inner);
  }

  const defaults = new Map<string, AccessLevel>();
  for (const row of data.defaults) defaults.set(row.module, defaultToLevel(row.level));

  const subordinateRoles = descendantRoleIds(data.roles, roleId);
  const subordinateUserIds = new Set<string>();
  for (const r of subordinateRoles)
    for (const u of usersByRole.get(r) ?? []) subordinateUserIds.add(u);

  const myRole = data.roles.find((r) => r.id === roleId);
  const peerIds = new Set<string>();
  if (myRole?.shareWithPeers) {
    for (const u of usersByRole.get(roleId) ?? []) if (u !== data.userId) peerIds.add(u);
  }

  const base = new Map<string, AccessLevel>();
  for (const u of subordinateUserIds) base.set(u, "read_write_delete");
  for (const u of peerIds) base.set(u, "read_write_delete");

  const memo = new Map<string, Set<string>>();
  const ownerLevelsByModule = new Map<string, Map<string, AccessLevel>>();
  const rulesByModule = new Map<string, (typeof data.rules)[number][]>();
  for (const rule of data.rules) {
    const list = rulesByModule.get(rule.module) ?? [];
    list.push(rule);
    rulesByModule.set(rule.module, list);
  }
  const modules = new Set<string>([
    ...rulesByModule.keys(),
    ...defaults.keys(),
    ...(Object.keys(data.profile.permissions.modules) as string[]),
  ]);
  for (const module of modules) {
    const levels = new Map(base);
    for (const rule of rulesByModule.get(module) ?? []) {
      const targets = subjectUsers(rule.targetKind, rule.targetId, data, usersByRole, memo);
      if (!targets.has(data.userId)) continue;
      for (const owner of subjectUsers(rule.sourceKind, rule.sourceId, data, usersByRole, memo)) {
        levels.set(owner, maxLevel(levels.get(owner) ?? "none", rule.level));
      }
    }
    ownerLevelsByModule.set(module, levels);
  }

  const territories = territoryRights(data);

  const snapshot = withTeamModules(data, {
    orgId: data.orgId,
    userId: data.userId,
    version: data.version,
    profileId: data.profile.id,
    profileName: data.profile.name,
    profileKind: data.profile.kind,
    permissions: data.profile.permissions,
    fieldAccess,
    roleId,
    ownerLevels: ownerLevelsByModule,
    defaults,
    subordinateUserIds,
    groupIds: new Set(
      [...new Set(data.groupMembers.map(({ groupId }) => groupId))].filter((id) =>
        subjectUsers("group", id, data, usersByRole, memo).has(data.userId),
      ),
    ),
    managesRoles: subordinateRoles.size > 0,
    ...territories,
    ...(data.sandboxOf ? { sandboxOf: data.sandboxOf } : {}),
  });
  // Over the rights in team modules, whose own fields can be hidden as well.
  return data.masking
    ? { ...snapshot, masking: data.masking, ...masksFor(snapshot, data.masking) }
    : snapshot;
}

const RECORD_LEVEL: Record<TeamProfile, AccessLevel> = {
  administrator: "read_write_delete",
  manager: "read_write_delete",
  member: "read",
  participant: "none",
  requester: "none",
};

/** Organization administrators keep everything; notes and files show once a profile has them. */
function teamPlace(
  { profile, profiles, teamspace }: AccessTeamModuleRow,
  person: AccessSnapshot,
): TeamModuleAccess {
  const teamspaceId = teamspace.id;
  if (person.profileKind === "administrator") {
    const used = new Set(Object.values(profiles).flatMap(({ actions }) => actions));
    return {
      profile: "administrator",
      teamspaceId,
      actions: new Set(
        TEAM_ACTIONS.filter((action) => !/^(notes|attachments)/.test(action) || used.has(action)),
      ),
    };
  }
  // Requesters are people from anywhere in the organization; the others work in the teamspace.
  const inside =
    profile === "requester" || teamspace.everyone || isInAudience(person, teamspace.subjects);
  if (!profile || !inside) return { profile: null, teamspaceId, actions: new Set() };
  return { profile, teamspaceId, actions: new Set(profiles[profile].actions) };
}

const LISTED = [
  "massUpdate",
  "massDelete",
  "changeOwner",
  "findAndMerge",
  "printView",
  "lock",
] as const;

/** The rights of a profile with those in team modules replaced by what the modules say. */
function teamPermissions(
  permissions: ProfilePermissions,
  teams: ReadonlyMap<string, TeamModuleAccess>,
): ProfilePermissions {
  const list = (names: readonly ModuleApiName[], action?: TeamAction) => [
    ...names.filter((name) => !teams.has(name)),
    ...[...teams].flatMap(([name, { profile, actions }]) =>
      action && opensModule(profile) && actions.has(action) ? [name as ModuleApiName] : [],
    ),
  ];
  const modules = Object.fromEntries(
    Object.entries(permissions.modules).filter(([name]) => !teams.has(name)),
  ) as ProfilePermissions["modules"];
  for (const [name, { profile, actions }] of teams)
    if (opensModule(profile))
      modules[name as ModuleApiName] = {
        view: true,
        create: actions.has("create"),
        edit: actions.has("edit"),
        delete: actions.has("delete"),
      };
  const { tools, email, admin } = permissions;
  return {
    ...permissions,
    modules,
    importModules: list(permissions.importModules, "import"),
    exportModules: list(permissions.exportModules, "export"),
    email: {
      send: list(email.send, "sendEmail"),
      mass: list(email.mass, "sendEmail"),
      delete: list(email.delete),
    },
    tools: {
      ...tools,
      ...Object.fromEntries(LISTED.map((name) => [name, list(tools[name], name)])),
      massTransfer: list(tools.massTransfer, "changeOwner"),
      share: list(tools.share),
      convert: list(tools.convert),
      enrollInCadence: list(tools.enrollInCadence),
    },
    admin: {
      ...admin,
      viewAllRecords: list(admin.viewAllRecords),
      modifyAllRecords: list(admin.modifyAllRecords),
    },
  };
}

/**
 * Puts the rights of every team module in place of whatever the profile, the role hierarchy, the
 * defaults and the sharing rules say about it (ADR 0046). Everything that decides about records
 * reads the snapshot, so this is the one place where team modules differ.
 */
function withTeamModules(data: AccessData, person: AccessSnapshot): AccessSnapshot {
  if (!data.teamModules?.length) return person;
  const teamModules = new Map(data.teamModules.map((row) => [row.module, teamPlace(row, person)]));
  if (person.profileKind === "administrator") return { ...person, teamModules };
  const fieldAccess = new Map(person.fieldAccess);
  const ownerLevels = new Map(person.ownerLevels);
  const defaults = new Map(person.defaults);
  for (const { module, profiles } of data.teamModules) {
    const profile = teamModules.get(module)?.profile ?? null;
    fieldAccess.delete(module);
    if (profile) fieldAccess.set(module, new Map(Object.entries(profiles[profile].fields)));
    ownerLevels.set(module, new Map());
    defaults.set(module, profile ? RECORD_LEVEL[profile] : "none");
  }
  return {
    ...person,
    permissions: teamPermissions(person.permissions, teamModules),
    fieldAccess,
    ownerLevels,
    defaults,
    teamModules,
  };
}

/**
 * The access of somebody who looks at their own requests in one team module: they make records and
 * read the ones they made, nothing else. Null for anybody who is no requester there.
 */
export function requestAccess(snapshot: AccessSnapshot, module: string): AccessSnapshot | null {
  const team = snapshot.teamModules?.get(module);
  if (snapshot.profileKind === "administrator" || team?.profile !== "requester") return null;
  return {
    ...snapshot,
    permissions: {
      ...snapshot.permissions,
      modules: {
        ...snapshot.permissions.modules,
        [module]: { view: true, create: team.actions.has("create"), edit: false, delete: false },
      },
    },
    teamModules: new Map(snapshot.teamModules).set(module, { ...team, requests: true }),
  };
}
