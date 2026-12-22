import { sql } from "drizzle-orm";
import { type OrgContext, withOrg } from "../tenancy";

/** How many opened records one user keeps. */
export const RECENT_ITEMS_LIMIT = 20;

export interface RecentItemRef {
  module: string;
  recordId: string;
}

/** What a user opened last; every statement carries the organization and the user. */
export const recentItems = {
  /** Newest first. */
  list: (ctx: OrgContext): Promise<RecentItemRef[]> =>
    withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT module, record_id FROM recent_items
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
        ORDER BY opened_at DESC, record_id LIMIT ${RECENT_ITEMS_LIMIT}`);
      return rows.map((row) => ({ module: String(row.module), recordId: String(row.record_id) }));
    }),
  /** Moves the record to the top and drops what falls past the limit. */
  remember: (ctx: OrgContext, { module, recordId }: RecentItemRef): Promise<void> =>
    withOrg(ctx, async (tx) => {
      await tx.execute(sql`
        INSERT INTO recent_items (organization_id, user_id, module, record_id, opened_at)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${recordId}, clock_timestamp())
        ON CONFLICT (organization_id, user_id, module, record_id)
        DO UPDATE SET opened_at = excluded.opened_at`);
      await tx.execute(sql`
        DELETE FROM recent_items
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
          AND (module, record_id) NOT IN (
            SELECT module, record_id FROM recent_items
            WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
            ORDER BY opened_at DESC, record_id LIMIT ${RECENT_ITEMS_LIMIT})`);
    }),
};
