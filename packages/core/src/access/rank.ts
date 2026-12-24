import { schema } from "@crm/db";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { TERRITORY_MODULES } from "../records/territories";
import { comparableRules } from "../security/effective";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type ProfilePermissions, parseStoredPermissions } from "./catalogue";
import { buildAccessSnapshot, can, maxLevel, recordLevel } from "./evaluate";
import { descendantRoleIds, peopleTree, wouldCircle } from "./hierarchy";
import { loadPeople, loadTerritories } from "./store";
import {
  ACCESS_LEVELS,
  type AccessData,
  type AccessFieldRow,
  type AccessLevel,
  type AccessMemberRow,
  type AccessRoleRow,
  type AccessSnapshot,
  type AccessTerritoryRow,
  type DefaultAccess,
  type FieldAccessMode,
  type GroupMemberKind,
  type ProfileKind,
  type SharingLevel,
  type StoredFieldAccess,
  type SubjectKind,
} from "./types";

/**
 * Nobody hands out more rights than they hold (docs/security/delegated-administration.md).
 * Administrators hold everything, so all of this concerns people who manage users with another
 * profile: every change they make is compared with their own rights before it is committed.
 */

type Profile = {
  id: string;
  name: string;
  kind: ProfileKind;
  permissions: ProfilePermissions;
  fieldRows: AccessFieldRow[];
};
type Person = AccessMemberRow;

/** Everything that decides about rights in one organization. */
export type AccessState = Pick<
  AccessData,
  "orgId" | "hierarchy" | "roles" | "groupMembers" | "defaults" | "rules" | "territories"
> & {
  profiles: ReadonlyMap<string, Profile>;
  /** Members, and the people of open invitations under an id of `INVITED`. */
  people: readonly Person[];
};

export type Actor = { administrator: boolean; snapshot: AccessSnapshot };

const INVITED = "invitation:";
export const invitedPerson = (invitationId: string) => `${INVITED}${invitationId}`;

const refuse = (key: string, text: string) => new ForbiddenError(errorText(key, text));
const tooMuch = () =>
  refuse("rightsBeyondOwn", "This would give more rights than you have yourself.");
const personHigher = () =>
  refuse("personHasMoreRights", "This person has more rights than you, or a role outside yours.");
const roleOutside = () =>
  refuse("roleOutsideOwn", "You can only use your own role and the roles below it.");

export async function loadAccessState(tx: Transaction, orgId: string): Promise<AccessState> {
  // One after the other: they share the connection of the transaction.
  const profiles = await tx
    .select()
    .from(schema.accessProfiles)
    .where(eq(schema.accessProfiles.organizationId, orgId));
  const fields = await tx
    .select()
    .from(schema.accessFieldPermissions)
    .where(eq(schema.accessFieldPermissions.organizationId, orgId));
  const { hierarchy, roles, members } = await loadPeople(tx, orgId);
  const invitations = await tx
    .select()
    .from(schema.invitations)
    .where(
      and(
        eq(schema.invitations.organizationId, orgId),
        isNull(schema.invitations.acceptedAt),
        isNull(schema.invitations.revokedAt),
        gt(schema.invitations.expiresAt, new Date()),
      ),
    );
  const groupMembers = await tx
    .select()
    .from(schema.accessGroupMembers)
    .where(eq(schema.accessGroupMembers.organizationId, orgId));
  const defaults = await tx
    .select()
    .from(schema.accessModuleDefaults)
    .where(eq(schema.accessModuleDefaults.organizationId, orgId));
  const rules = await tx
    .select()
    .from(schema.accessSharingRules)
    .where(eq(schema.accessSharingRules.organizationId, orgId));
  const territories = await loadTerritories(tx, orgId);
  const systemProfile = (kind: string) => profiles.find((row) => row.kind === kind)?.id ?? "";
  const rootRole = roles.find((row) => row.parentRoleId === null)?.id ?? "";
  return {
    orgId,
    territories,
    profiles: new Map(
      profiles.map((row) => [
        row.id,
        {
          id: row.id,
          name: row.name,
          kind: row.kind as ProfileKind,
          permissions: parseStoredPermissions(row.permissions),
          fieldRows: fields
            .filter((field) => field.profileId === row.id)
            .map((field) => ({
              module: field.module,
              field: field.fieldApiName,
              access: field.access as StoredFieldAccess,
            })),
        },
      ]),
    ),
    hierarchy,
    roles,
    people: [
      ...members,
      ...invitations.map((row) => ({
        userId: invitedPerson(row.id),
        roleId: row.roleId ?? rootRole,
        profileId:
          row.profileId ?? systemProfile(row.role === "admin" ? "administrator" : "standard"),
      })),
    ],
    groupMembers: groupMembers.map((row) => ({
      groupId: row.groupId,
      kind: row.memberKind as GroupMemberKind,
      memberId: row.memberId,
    })),
    defaults: defaults.map((row) => ({ module: row.module, level: row.level as DefaultAccess })),
    rules: rules.map((row) => ({
      id: row.id,
      module: row.module,
      sourceKind: row.sourceKind as SubjectKind,
      sourceId: row.sourceId,
      targetKind: row.targetKind as SubjectKind,
      targetId: row.targetId,
      level: row.level as SharingLevel,
    })),
  };
}

function snapshotOf(state: AccessState, userId: string): AccessSnapshot | null {
  const person = state.people.find((row) => row.userId === userId);
  const profile = person && state.profiles.get(person.profileId);
  if (!person || !profile) return null;
  return buildAccessSnapshot({
    orgId: state.orgId,
    userId,
    version: 0,
    profile,
    fieldRows: profile.fieldRows,
    ...(state.hierarchy ? { hierarchy: state.hierarchy } : {}),
    roles: state.roles,
    members: state.people,
    groupMembers: state.groupMembers,
    defaults: state.defaults,
    rules: state.rules,
    territories: state.territories ?? [],
  });
}

/** The person making a change, with the rights stored right now. */
export function actorIn(state: AccessState, userId: string): Actor {
  const snapshot = snapshotOf(state, userId);
  if (!snapshot) throw new NotFoundError();
  return { administrator: snapshot.profileKind === "administrator", snapshot };
}

// ------------------------------------------------------------ comparing rights

/** Every single right of a profile as one entry; `onlyListSubordinates` is the lack of one. */
function rightsOf(permissions: ProfilePermissions): Set<string> {
  const rights = new Set<string>();
  const walk = (value: unknown, path: string) => {
    if (path === "tools.onlyListSubordinates") {
      if (value !== true) rights.add("tools.listEverybody");
    } else if (value === true) rights.add(path);
    else if (Array.isArray(value)) for (const item of value) rights.add(`${path}.${String(item)}`);
    else if (value && typeof value === "object")
      for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key);
  };
  walk(permissions, "");
  return rights;
}

const FIELD_RANK: Record<FieldAccessMode, number> = { hidden: 0, read_only: 1, read_write: 2 };
type Rights = Pick<AccessSnapshot, "profileKind" | "permissions" | "fieldAccess">;

/** -1 when the module itself is closed. */
function fieldRank(rights: Rights | null, module: string, field: string): number {
  if (!rights || !can(rights as AccessSnapshot, module, "view")) return -1;
  return FIELD_RANK[rights.fieldAccess.get(module)?.get(field) ?? "read_write"];
}

/** Whether `after` allows something that `before` did not and the actor may not do either. */
function profileGains(before: Rights | null, after: Rights, actor: AccessSnapshot): boolean {
  if (before?.profileKind === "administrator") return false;
  if (after.profileKind === "administrator") return true;
  const had = before ? rightsOf(before.permissions) : new Set<string>();
  const own = rightsOf(actor.permissions);
  for (const right of rightsOf(after.permissions))
    if (!had.has(right) && !own.has(right)) return true;
  for (const [module, fields] of actor.fieldAccess)
    for (const field of fields.keys()) {
      const rank = fieldRank(after, module, field);
      if (rank > fieldRank(before, module, field) && rank > fieldRank(actor, module, field))
        return true;
    }
  return false;
}

const levelRank = (level: AccessLevel) => ACCESS_LEVELS.indexOf(level);

/** What the person reaches on records of `owner`; null stands for any owner at all. */
function reach(snapshot: AccessSnapshot | null, module: string, owner: string | null): AccessLevel {
  if (!snapshot || !can(snapshot, module, "view")) return "none";
  const shared = owner ? snapshot.ownerLevels.get(module)?.get(owner) : undefined;
  return maxLevel(recordLevel(snapshot, module, owner), shared ?? "none");
}

function recordGains(
  before: AccessSnapshot | null,
  after: AccessSnapshot,
  actor: AccessSnapshot,
): boolean {
  for (const [module, owners] of after.ownerLevels)
    for (const owner of [null, ...owners.keys()]) {
      // People who have not joined own nothing, and everyone owns their own records.
      if (owner === after.userId || owner?.startsWith(INVITED)) continue;
      const rank = levelRank(reach(after, module, owner));
      if (
        rank > levelRank(reach(before, module, owner)) &&
        rank > levelRank(reach(actor, module, owner))
      )
        return true;
    }
  for (const module of TERRITORY_MODULES)
    for (const id of after.territoryLevels?.keys() ?? []) {
      const rank = levelRank(territoryReach(after, module, id));
      if (
        rank > levelRank(territoryReach(before, module, id)) &&
        rank > levelRank(territoryReach(actor, module, id))
      )
        return true;
    }
  return false;
}

/** What the person reaches on the records of a territory, whoever owns them. */
const territoryReach = (
  snapshot: AccessSnapshot | null,
  module: string,
  id: string,
): AccessLevel =>
  snapshot && can(snapshot, module, "view") ? recordLevel(snapshot, module, null, [id]) : "none";

const profileRights = (profile: Profile): Rights => {
  const fieldAccess = new Map<string, Map<string, FieldAccessMode>>();
  for (const { module, field, access } of profile.fieldRows)
    fieldAccess.set(module, (fieldAccess.get(module) ?? new Map()).set(field, access));
  return { profileKind: profile.kind, permissions: profile.permissions, fieldAccess };
};

const sharingOf = (state: AccessState) =>
  JSON.stringify([
    state.roles.map(({ id, parentRoleId, shareWithPeers }) => [id, parentRoleId, shareWithPeers]),
    state.people.map(({ userId, roleId, reportsTo }) => [userId, roleId, reportsTo ?? null]),
    state.hierarchy,
    state.groupMembers,
    state.defaults,
    state.rules,
    state.territories,
  ]);

/**
 * Refuses the change between the two states when any profile or person has gained something the
 * actor does not hold, in whatever way: a profile, a role, a group, a rule or a default.
 */
export function assertNothingBeyond(actor: Actor, before: AccessState, after: AccessState): void {
  if (actor.administrator) return;
  for (const profile of after.profiles.values()) {
    const old = before.profiles.get(profile.id);
    if (profileGains(old ? profileRights(old) : null, profileRights(profile), actor.snapshot))
      throw tooMuch();
  }
  const sharingChanged = sharingOf(before) !== sharingOf(after);
  for (const person of after.people) {
    const old = before.people.find((row) => row.userId === person.userId);
    const sameProfile =
      old?.profileId === person.profileId &&
      JSON.stringify(before.profiles.get(person.profileId)?.permissions) ===
        JSON.stringify(after.profiles.get(person.profileId)?.permissions);
    if (sameProfile && !sharingChanged) continue;
    const now = snapshotOf(after, person.userId);
    if (!now) continue;
    const then = old ? snapshotOf(before, person.userId) : null;
    if (
      profileGains(then, now, actor.snapshot) ||
      (now.profileKind !== "administrator" && recordGains(then, now, actor.snapshot))
    )
      throw tooMuch();
  }
}

// ------------------------------------------------------------- who and what is within reach

/** The actor's own role and everything below it. */
export function ownRoles(actor: Actor, roles: readonly AccessRoleRow[]): ReadonlySet<string> {
  if (actor.administrator) return new Set(roles.map(({ id }) => id));
  return new Set([actor.snapshot.roleId, ...descendantRoleIds(roles, actor.snapshot.roleId)]);
}

export function assertRoleWithin(actor: Actor, roles: readonly AccessRoleRow[], roleId: string) {
  if (!ownRoles(actor, roles).has(roleId)) throw roleOutside();
}

/** Roles are changed from above: a change of the own role could open the records of peers. */
export function assertRoleBelow(actor: Actor, roles: readonly AccessRoleRow[], roleId: string) {
  if (actor.administrator) return;
  if (roleId === actor.snapshot.roleId || !ownRoles(actor, roles).has(roleId)) throw roleOutside();
}

const profileWithin = (actor: Actor, profile: Profile) =>
  actor.administrator || !profileGains(null, profileRights(profile), actor.snapshot);

export function assertProfileWithin(actor: Actor, state: AccessState, profileId: string): void {
  const profile = state.profiles.get(profileId);
  if (profile && !profileWithin(actor, profile))
    throw refuse("profileHasMoreRights", "This profile has more rights than you.");
}

export function personWithin(actor: Actor, state: AccessState, userId: string): boolean {
  if (actor.administrator) return true;
  const person = state.people.find((row) => row.userId === userId);
  const profile = person && state.profiles.get(person.profileId);
  if (!person || !profile) return false;
  return (
    profileWithin(actor, profile) &&
    ownRoles(actor, state.roles).has(person.roleId) &&
    leadsNobodyElse(actor, state, userId)
  );
}

/**
 * Whether the actor sees everybody the person sees through the hierarchy. By roles that follows
 * from the role; by managers somebody with a lower role can lead others, even the actor.
 */
function leadsNobodyElse(actor: Actor, state: AccessState, userId: string): boolean {
  if (state.hierarchy?.kind !== "reporting") return true;
  const { hierarchy, roles, people: members } = state;
  const own = actor.snapshot.subordinateUserIds;
  return [...peopleTree({ hierarchy, roles, members }).below(userId)].every((id) => own.has(id));
}

/** People with more rights are not changed from below: not their rights, membership or password. */
export function assertPersonWithin(actor: Actor, state: AccessState, userId: string): void {
  if (!personWithin(actor, state, userId)) throw personHigher();
}

/**
 * A rule about the records of the roles below one's own, or about a module one reaches in full.
 * Checked besides the comparison, because roles without people yet would hide what a rule gives.
 */
export function assertMayShare(
  actor: Actor,
  { hierarchy, roles }: Pick<AccessState, "hierarchy" | "roles">,
  rule: { module: string; sourceKind: SubjectKind; sourceId: string; level: SharingLevel },
): void {
  if (actor.administrator) return;
  if (levelRank(reach(actor.snapshot, rule.module, null)) >= levelRank(rule.level)) return;
  // By managers a role says nothing about who is below: its people can report to anybody.
  if (
    hierarchy?.kind !== "reporting" &&
    rule.sourceKind !== "group" &&
    descendantRoleIds(roles, actor.snapshot.roleId).has(rule.sourceId)
  )
    return;
  throw tooMuch();
}

/** Runs a change of rights and refuses it when it goes beyond the actor's own. */
export async function withinOwnRights<T>(
  tx: Transaction,
  ctx: OrgContext,
  work: (actor: Actor, state: AccessState) => Promise<T>,
): Promise<T> {
  const before = await loadAccessState(tx, ctx.orgId);
  const actor = actorIn(before, ctx.userId);
  if (actor.administrator) return work(actor, before);
  // Policies name people by role and group too, and only administrators decide about them.
  const guarded = before.people
    .map(({ userId }) => userId)
    .filter((id) => id === ctx.userId || !personWithin(actor, before, id));
  const rules = await comparableRules(tx, ctx.orgId, guarded);
  const result = await work(actor, before);
  assertNothingBeyond(actor, before, await loadAccessState(tx, ctx.orgId));
  for (const [userId, now] of await comparableRules(tx, ctx.orgId, [...rules.keys()]))
    if (now !== rules.get(userId))
      throw refuse(
        "policyPeopleHigher",
        "This would change which security policy holds for you or for somebody with more rights.",
      );
  return result;
}

/**
 * The same for a change of the territories, which the record store keeps. `moved` names those that
 * may now hold other records: what people had there before says nothing about the new ones.
 */
export async function assertTerritoriesWithin(
  ctx: OrgContext,
  change: {
    before: readonly AccessTerritoryRow[];
    after: readonly AccessTerritoryRow[];
    moved: ReadonlySet<string>;
  },
): Promise<void> {
  await withOrg(ctx, async (tx) => {
    const state = await loadAccessState(tx, ctx.orgId);
    // Without anybody in them, so that the tree stays whole for the others.
    const territories = change.before.map((territory) =>
      change.moved.has(territory.id) ? { ...territory, managerId: null, memberIds: [] } : territory,
    );
    const before = { ...state, territories };
    assertNothingBeyond(actorIn(before, ctx.userId), before, {
      ...state,
      territories: change.after,
    });
  });
}

/** An own profile or role is changed by somebody else, unless one is an administrator. */
export function assertNotOwnAccess(actor: Actor, userId: string): void {
  if (!actor.administrator && userId === actor.snapshot.userId)
    throw refuse("ownAccessUnchangeable", "You cannot change your own profile or role.");
}

/**
 * Checks an invitation when it is accepted: whoever wrote it must still be able to give these
 * rights. Otherwise a person who loses them could come back through an invitation of their own.
 */
export function assertInvitationHolds(
  state: AccessState,
  invitation: { id: string; invitedBy: string },
): void {
  const lost = () =>
    new ConflictError(
      errorText(
        "invitationInviterLost",
        "Whoever invited you may not give these rights any more. Ask for a new invitation.",
      ),
    );
  const inviter = snapshotOf(state, invitation.invitedBy);
  if (!inviter) throw lost();
  if (inviter.profileKind === "administrator") return;
  const actor = { administrator: false, snapshot: inviter };
  const invited = snapshotOf(state, invitedPerson(invitation.id));
  if (
    !inviter.permissions.admin.userManagement ||
    !invited ||
    !personWithin(actor, state, invited.userId) ||
    recordGains(null, invited, inviter)
  )
    throw lost();
}

/** What the signed-in person may choose and change on the user pages; null means everything. */
export type GrantableAccess = {
  profileIds: string[];
  roleIds: string[];
  /** Members whose rights, membership and password the person may change. */
  userIds: string[];
} | null;

export function grantableIn(state: AccessState, userId: string): GrantableAccess {
  const actor = actorIn(state, userId);
  if (actor.administrator) return null;
  return {
    profileIds: [...state.profiles.values()]
      .filter((p) => profileWithin(actor, p))
      .map((p) => p.id),
    roleIds: [...ownRoles(actor, state.roles)],
    userIds: state.people
      .map((person) => person.userId)
      .filter((id) => id !== userId && personWithin(actor, state, id)),
  };
}

// ------------------------------------------------------------- reporting lines

/** The manager of a person: a member, not the person, and nobody who reports to the person. */
export function assertManager(
  people: AccessState["people"],
  userId: string,
  managerId: string,
): void {
  const refuse = (key: string, text: string) =>
    new ValidationError({ reportsTo: [errorText(key, text)] });
  if (managerId.startsWith(INVITED) || !people.some((row) => row.userId === managerId))
    throw refuse("managerUnknown", "Choose a member of this organization.");
  if (managerId === userId) throw refuse("managerSelf", "Nobody can report to themselves.");
  if (wouldCircle(people, userId, managerId))
    throw refuse(
      "managerCircle",
      "The person you chose already reports to this user, directly or through others. Choose somebody else.",
    );
}

/** Whether the actor is, or stands above, the person in the hierarchy that decides. */
const reaches = (actor: Actor, userId: string) =>
  actor.administrator ||
  userId === actor.snapshot.userId ||
  actor.snapshot.subordinateUserIds.has(userId);
const managerOutside = () =>
  refuse(
    "managerOutsideOwn",
    "You can only decide about people who report to you, and only among them and yourself.",
  );

/**
 * A user manager moves people about below themselves only, as with roles. The comparison of rights
 * alone would let them hand their people to somebody whom they do not lead.
 */
export function assertLineWithin(actor: Actor, userId: string, managerId: string | null): void {
  if (!reaches(actor, userId) || (managerId && !reaches(actor, managerId))) throw managerOutside();
}

/**
 * Before somebody leaves: their reports go to `reportsTo`, or stay without a manager. Runs inside
 * the comparison of rights of the caller.
 */
export async function handOverReports(
  tx: Transaction,
  orgId: string,
  actor: Actor,
  { hierarchy, people }: Pick<AccessState, "hierarchy" | "people">,
  userId: string,
  reportsTo: string | null,
): Promise<void> {
  if (reportsTo) {
    assertManager(people, userId, reportsTo);
    // Whoever is above the leaver sees the reports already. Anybody else is chosen like a manager.
    if (!actor.administrator && !wouldCircle(people, reportsTo, userId)) {
      if (hierarchy?.kind !== "reporting") throw managerOutside();
      assertLineWithin(actor, userId, reportsTo);
    }
  }
  await tx
    .update(schema.memberAccess)
    .set({ reportsTo })
    .where(
      and(eq(schema.memberAccess.organizationId, orgId), eq(schema.memberAccess.reportsTo, userId)),
    );
}
