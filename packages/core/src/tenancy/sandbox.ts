import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../database";
import { ConflictError, errorText } from "../errors";

/** What an organization is never changes: a rebuilt sandbox is a new one. */
const known = new Map<string, boolean>();
const KNOWN_MAX = 5_000;

/**
 * Whether the organization is a sandbox (ADR 0043). Whatever would send something out of the
 * application, or run by the clock, asks this first.
 */
export async function isSandbox(orgId: string): Promise<boolean> {
  const held = known.get(orgId);
  if (held !== undefined) return held;
  const [row] = await getDb()
    .select({ sandboxOf: schema.organizations.sandboxOf })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  // Unknown or already deleted: nothing may leave in its name either.
  if (!row) return true;
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(orgId, row.sandboxOf !== null);
  return row.sandboxOf !== null;
}

export async function assertNotSandbox(orgId: string): Promise<void> {
  if (await isSandbox(orgId))
    throw new ConflictError(
      errorText("sandboxOnly", "This cannot be done inside a sandbox. Go back to production."),
    );
}

/**
 * The way into a sandbox: the person is on its list, it is active, and production still has them
 * as a member. Null means there is nothing at this address for them.
 */
export async function sandboxDoor(copyId: string, userId: string) {
  const { rows } = await getDb().execute(sql`
    SELECT o.id, o.security_rules AS secured, v.version
    FROM sandboxes s
    JOIN sandbox_users u ON u.organization_id = s.organization_id AND u.sandbox_id = s.id
    JOIN memberships m ON m.organization_id = s.organization_id AND m.user_id = u.user_id
    JOIN organizations o ON o.id = s.organization_id
    LEFT JOIN access_versions v ON v.organization_id = o.id
    WHERE s.copy_id = ${copyId}::uuid AND s.active AND u.user_id = ${userId}::uuid`);
  const [row] = rows;
  return row
    ? { id: String(row.id), secured: row.secured === true, accessVersion: Number(row.version ?? 0) }
    : null;
}
