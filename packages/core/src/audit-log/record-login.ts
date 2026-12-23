import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../database";
import { systemOrgContext, withOrg } from "../tenancy";
import type { LoginOutcome } from "./model";

/**
 * Notes one sign-in attempt in every organization of the user. An address without an account, or
 * a user without an organization, leaves nothing: no organization could read it.
 */
export async function recordLogin(login: {
  email: string;
  outcome: LoginOutcome;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const memberships = await getDb()
    .select({ orgId: schema.memberships.organizationId, userId: schema.users.id })
    .from(schema.users)
    .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
    .where(eq(schema.users.email, login.email));
  for (const { orgId, userId } of memberships)
    await withOrg(systemOrgContext(orgId, userId), async (tx) => {
      await tx.execute(sql`
        INSERT INTO login_history
          (organization_id, user_id, occurred_at, outcome, ip_address, user_agent)
        VALUES (${orgId}, ${userId}, ${now}::timestamptz, ${login.outcome},
          ${login.ipAddress?.slice(0, 100) || null}, ${login.userAgent?.slice(0, 500) || null})`);
    });
}
