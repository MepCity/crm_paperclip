import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../database";
import { ConflictError, errorText } from "../errors";

/** What an organization is never changes: a rebuilt sandbox is a new one. */
const known = new Map<string, string | null>();
const KNOWN_MAX = 5_000;

/** The production organization of a sandbox, null for any other, undefined for an unknown one. */
export async function productionOf(orgId: string): Promise<string | null | undefined> {
  const held = known.get(orgId);
  if (held !== undefined) return held;
  const [row] = await getDb()
    .select({ sandboxOf: schema.organizations.sandboxOf })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) return undefined;
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(orgId, row.sandboxOf);
  return row.sandboxOf;
}

/**
 * Whether the organization is a sandbox (ADR 0043). Whatever would send something out of the
 * application, or run by the clock, asks this first. Nothing may leave in the name of one that is
 * unknown or already deleted either.
 */
export const isSandbox = async (orgId: string): Promise<boolean> =>
  (await productionOf(orgId)) !== null;

export async function assertNotSandbox(orgId: string): Promise<void> {
  if (await isSandbox(orgId))
    throw new ConflictError(
      errorText("sandboxOnly", "This cannot be done inside a sandbox. Go back to production."),
    );
}

/** Whether the profile `p` may manage sandboxes; `kind` alone decides for administrators. */
const MANAGES = `(p.kind = 'administrator'
  OR coalesce(p.permissions #>> '{admin,manageSandbox}' = 'true', false))`;

/**
 * People on a list, `u`, whose membership, role and profile in production are still those they were
 * put on it with, and who did not lose the right to manage sandboxes. A copy keeps the rights of its
 * day, so anybody else could still see there what production took from them.
 */
export const SANDBOX_STANDING = `EXISTS (SELECT 1 FROM memberships m
  JOIN member_access a ON a.organization_id = m.organization_id AND a.user_id = m.user_id
  JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
  WHERE m.organization_id = u.organization_id AND m.user_id = u.user_id
    AND m.role = u.role AND a.profile_id = u.profile_id AND a.role_id = u.role_id
    AND (NOT u.manages OR ${MANAGES}))`;

/** Puts people on the list of a sandbox with what production gives them now. */
export const ADD_SANDBOX_USERS = `INSERT INTO sandbox_users
    (organization_id, sandbox_id, user_id, role, profile_id, role_id, manages)
  SELECT m.organization_id, $2::uuid, m.user_id, m.role, a.profile_id, a.role_id, ${MANAGES}
  FROM memberships m
  JOIN member_access a ON a.organization_id = m.organization_id AND a.user_id = m.user_id
  JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
  WHERE m.organization_id = $1::uuid AND m.user_id = ANY ($3::uuid[])`;

/**
 * The way into a sandbox: the person is on its list, it is active, and production still gives them
 * what it gave them then. Null means there is nothing at this address for them.
 */
export async function sandboxDoor(copyId: string, userId: string) {
  const { rows } = await getDb().execute(sql`
    SELECT o.id, o.security_rules AS secured, v.version
    FROM sandboxes s
    JOIN sandbox_users u ON u.organization_id = s.organization_id AND u.sandbox_id = s.id
    JOIN organizations o ON o.id = s.organization_id
    LEFT JOIN access_versions v ON v.organization_id = o.id
    WHERE s.copy_id = ${copyId}::uuid AND s.active AND u.user_id = ${userId}::uuid
      AND ${sql.raw(SANDBOX_STANDING)}`);
  const [row] = rows;
  return row
    ? { id: String(row.id), secured: row.secured === true, accessVersion: Number(row.version ?? 0) }
    : null;
}
