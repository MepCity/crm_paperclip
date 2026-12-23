import { sql } from "drizzle-orm";
import { type OrgContext, userNameMap, withOrg } from "../tenancy";
import { requireSecurityAccess } from "./guard";
import type { HistoryPage, LoginEntry, LoginOutcome, LoginQuery } from "./model";
import { decodeCursor, pageLimit, toPage } from "./page";

/** Sign-ins of the organization's members, newest first; `admin.userManagement` only. */
export async function listLogins(
  ctx: OrgContext,
  query: LoginQuery,
): Promise<HistoryPage<LoginEntry>> {
  await requireSecurityAccess(ctx);
  const limit = pageLimit(query.limit);
  const after = decodeCursor(query.cursor);
  const [names, found] = await Promise.all([
    userNameMap(ctx),
    withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT id, occurred_at, user_id, outcome, ip_address, user_agent FROM login_history
        WHERE organization_id = ${ctx.orgId}
          ${query.userId ? sql`AND user_id = ${query.userId}` : sql``}
          ${query.outcome ? sql`AND outcome = ${query.outcome}` : sql``}
          ${query.from ? sql`AND occurred_at >= ${query.from.toISOString()}::timestamptz` : sql``}
          ${query.before ? sql`AND occurred_at < ${query.before.toISOString()}::timestamptz` : sql``}
          ${
            after
              ? sql`AND (occurred_at, id::text COLLATE "C") < (${after.at}::timestamptz, ${after.id})`
              : sql``
          }
        ORDER BY occurred_at DESC, id::text COLLATE "C" DESC LIMIT ${limit + 1}`);
      return rows;
    }),
  ]);
  return toPage(
    found.map((row) => ({
      id: String(row.id),
      occurredAt: new Date(row.occurred_at as string).toISOString(),
      userId: String(row.user_id),
      userName: names.get(String(row.user_id)) ?? null,
      outcome: row.outcome as LoginOutcome,
      ipAddress: row.ip_address as string | null,
      userAgent: row.user_agent as string | null,
    })),
    limit,
  );
}
