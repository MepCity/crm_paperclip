import { schema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { descendantRoleIds, resolveGroupUsers } from "../access/groups";
import type { AccessGroupMemberRow, AccessRoleRow } from "../access/types";
import { rowsOf } from "../approvals/shared";
import { getDb } from "../database";
import { systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import {
  type Assignee,
  mergePasswordRules,
  mergeSessionRules,
  type PasswordRules,
  POLICY_PARTS,
  type PolicyRules,
  policyRulesSchema,
  type SessionRules,
} from "./model";

export type StoredPolicy = {
  id: string;
  position: number | null;
  assignees: Assignee[];
  rules: PolicyRules;
  updatedAt: Date;
};
/** A person as far as policies can name one. */
export type Subject = { userId: string; roleId: string };
export type EffectiveRules = PolicyRules & {
  /** Since when the session part holds; nobody is idle for longer than their rule exists. */
  sessionSince?: Date;
};

export async function readPolicies(tx: Transaction, orgId: string): Promise<StoredPolicy[]> {
  const rows = rowsOf(
    await tx.execute(sql`
      SELECT id, position, assignees, rules, updated_at FROM security_policies
      WHERE organization_id = ${orgId} ORDER BY position ASC NULLS LAST`),
  );
  return rows.map((row) => ({
    id: String(row.id),
    position: row.position === null ? null : Number(row.position),
    assignees: row.assignees as Assignee[],
    // A rule this version cannot read must not silently disappear.
    rules: policyRulesSchema.parse(row.rules),
    updatedAt: new Date(String(row.updated_at)),
  }));
}

type People = {
  roles: AccessRoleRow[];
  groupMembers: AccessGroupMemberRow[];
  usersByRole: Map<string, string[]>;
};

async function readPeople(tx: Transaction, orgId: string): Promise<People> {
  const roles = await tx
    .select()
    .from(schema.accessRoles)
    .where(eq(schema.accessRoles.organizationId, orgId));
  const groupMembers = await tx
    .select()
    .from(schema.accessGroupMembers)
    .where(eq(schema.accessGroupMembers.organizationId, orgId));
  const members = await tx
    .select({ userId: schema.memberAccess.userId, roleId: schema.memberAccess.roleId })
    .from(schema.memberAccess)
    .where(eq(schema.memberAccess.organizationId, orgId));
  const usersByRole = new Map<string, string[]>();
  for (const { userId, roleId } of members)
    usersByRole.set(roleId, [...(usersByRole.get(roleId) ?? []), userId]);
  return {
    roles,
    groupMembers: groupMembers.map(({ groupId, memberKind, memberId }) => ({
      groupId,
      kind: memberKind as AccessGroupMemberRow["kind"],
      memberId,
    })),
    usersByRole,
  };
}

function names(assignee: Assignee, person: Subject, people: People): boolean {
  switch (assignee.kind) {
    case "user":
      return assignee.id === person.userId;
    case "role":
      return assignee.id === person.roleId;
    case "role_and_subordinates":
      return (
        assignee.id === person.roleId ||
        descendantRoleIds(people.roles, assignee.id).has(person.roleId)
      );
    case "group":
      return resolveGroupUsers(
        assignee.id,
        people.groupMembers,
        people.roles,
        people.usersByRole,
      ).has(person.userId);
  }
}

/** Each part comes from the first policy that is for this person and has it. */
export function decide(
  policies: readonly StoredPolicy[],
  person: Subject,
  people: People,
): EffectiveRules {
  const mine = policies.filter(
    ({ position, assignees }) =>
      position === null || assignees.some((assignee) => names(assignee, person, people)),
  );
  const rules: EffectiveRules = {};
  for (const part of POLICY_PARTS) {
    const from = mine.find((policy) => policy.rules[part] !== undefined);
    if (!from) continue;
    Object.assign(rules, { [part]: from.rules[part] });
    if (part === "session") rules.sessionSince = from.updatedAt;
  }
  return rules;
}

/** The rules for one member, read in the caller's transaction and never from the cache. */
export async function rulesInTransaction(
  tx: Transaction,
  orgId: string,
  userId: string,
): Promise<EffectiveRules> {
  const [me] = await tx
    .select({ roleId: schema.memberAccess.roleId })
    .from(schema.memberAccess)
    .where(
      and(eq(schema.memberAccess.organizationId, orgId), eq(schema.memberAccess.userId, userId)),
    );
  return decide(
    await readPolicies(tx, orgId),
    { userId, roleId: me?.roleId ?? "" },
    await readPeople(tx, orgId),
  );
}

/** The rules of several members as text, to compare them before and after a change. */
export async function comparableRules(
  tx: Transaction,
  orgId: string,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  const policies = userIds.length ? await readPolicies(tx, orgId) : [];
  if (!policies.length) return new Map();
  const people = await readPeople(tx, orgId);
  const roleOf = new Map(
    [...people.usersByRole].flatMap(([roleId, ids]) => ids.map((id) => [id, roleId] as const)),
  );
  return new Map(
    userIds.flatMap((userId) => {
      const roleId = roleOf.get(userId);
      if (roleId === undefined) return [];
      const rules = decide(policies, { userId, roleId }, people);
      return [[userId, JSON.stringify(POLICY_PARTS.map((part) => rules[part] ?? null))] as const];
    }),
  );
}

const CACHE_MAX = 2000;
const cache = new Map<string, EffectiveRules>();

/**
 * The rules for one member. Every write that could change them raises the access version of the
 * organization, in every server process at once, so the version is all the cache needs.
 */
export async function rulesFor(
  orgId: string,
  userId: string,
  accessVersion: number,
): Promise<EffectiveRules> {
  const key = `${orgId}:${userId}:${accessVersion}`;
  const known = cache.get(key);
  if (known) return known;
  const rules = await withOrg(systemOrgContext(orgId, userId), (tx) =>
    rulesInTransaction(tx, orgId, userId),
  );
  cache.set(key, rules);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return rules;
}

/** What all organizations of an account ask of its password and its sessions together. */
export type AccountRules = {
  password: PasswordRules | null;
  session: SessionRules;
  sessionSince: Date | null;
  secondFactorRequired: boolean;
};

export async function accountRules(userId: string): Promise<AccountRules | null> {
  const orgs = await getDb()
    .select({ id: schema.organizations.id, version: schema.accessVersions.version })
    .from(schema.memberships)
    .innerJoin(
      schema.organizations,
      and(
        eq(schema.organizations.id, schema.memberships.organizationId),
        schema.organizations.securityRules,
        // What is tried out in a sandbox says nothing about the account.
        isNull(schema.organizations.sandboxOf),
      ),
    )
    .leftJoin(
      schema.accessVersions,
      eq(schema.accessVersions.organizationId, schema.organizations.id),
    )
    .where(eq(schema.memberships.userId, userId));
  if (!orgs.length) return null;
  const all = await Promise.all(orgs.map(({ id, version }) => rulesFor(id, userId, version ?? 0)));
  const since = all.flatMap(({ sessionSince }) => (sessionSince ? [sessionSince.getTime()] : []));
  return {
    password: mergePasswordRules(all.flatMap(({ password }) => (password ? [password] : []))),
    session: mergeSessionRules(all.flatMap(({ session }) => (session ? [session] : []))),
    sessionSince: since.length ? new Date(Math.max(...since)) : null,
    secondFactorRequired: all.some(({ secondFactor }) => secondFactor?.required),
  };
}

/** The password rules waiting for somebody who signs up to follow an invitation. */
export async function invitedPasswordRules(email: string): Promise<PasswordRules | null> {
  const invitations = await getDb()
    .select({ orgId: schema.invitations.organizationId, roleId: schema.invitations.roleId })
    .from(schema.invitations)
    .innerJoin(
      schema.organizations,
      and(
        eq(schema.organizations.id, schema.invitations.organizationId),
        schema.organizations.securityRules,
      ),
    )
    .where(
      and(
        eq(schema.invitations.email, email),
        sql`${schema.invitations.acceptedAt} IS NULL AND ${schema.invitations.revokedAt} IS NULL
          AND ${schema.invitations.expiresAt} > now()`,
      ),
    );
  const rules: PasswordRules[] = [];
  for (const { orgId, roleId } of invitations)
    await withOrg(systemOrgContext(orgId), async (tx) => {
      const people = await readPeople(tx, orgId);
      const role = roleId ?? people.roles.find((row) => row.parentRoleId === null)?.id ?? "";
      const person = { userId: "invited", roleId: role };
      people.usersByRole.set(role, [...(people.usersByRole.get(role) ?? []), person.userId]);
      const { password } = decide(await readPolicies(tx, orgId), person, people);
      if (password) rules.push(password);
    });
  return mergePasswordRules(rules);
}
