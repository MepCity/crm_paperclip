import { schema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../database";
import { isAddressAllowed } from "../security/addresses";
import { rulesFor } from "../security/effective";
import { systemOrgContext, withOrg } from "../tenancy";
import type { LoginOutcome } from "./model";

/**
 * Notes one sign-in attempt in every organization of the user. An address without an account, or
 * a user without an organization, leaves nothing: no organization could read it. A successful one
 * counts as blocked where the organization is closed to the address it came from.
 */
export async function recordLogin(login: {
  user: { email: string } | { id: string };
  outcome: Exclude<LoginOutcome, "blocked">;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const memberships = await getDb()
    .select({
      orgId: schema.memberships.organizationId,
      userId: schema.users.id,
      secured: schema.organizations.securityRules,
      version: schema.accessVersions.version,
    })
    .from(schema.users)
    .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .leftJoin(
      schema.accessVersions,
      eq(schema.accessVersions.organizationId, schema.organizations.id),
    )
    .where(
      and(
        "id" in login.user
          ? eq(schema.users.id, login.user.id)
          : eq(schema.users.email, login.user.email),
        isNull(schema.organizations.sandboxOf),
      ),
    );
  for (const { orgId, userId, secured, version } of memberships) {
    const addresses =
      secured && login.outcome === "success"
        ? (await rulesFor(orgId, userId, version ?? 0)).addresses
        : undefined;
    const blocked = addresses?.length && !isAddressAllowed(login.ipAddress, addresses);
    await withOrg(systemOrgContext(orgId, userId), async (tx) => {
      await tx.execute(sql`
        INSERT INTO login_history
          (organization_id, user_id, occurred_at, outcome, ip_address, user_agent)
        VALUES (${orgId}, ${userId}, ${now}::timestamptz, ${blocked ? "blocked" : login.outcome},
          ${login.ipAddress?.slice(0, 100) || null}, ${login.userAgent?.slice(0, 500) || null})`);
    });
  }
}
