import { sql } from "drizzle-orm";
import { iso, type Row, rowsOf } from "../approvals/shared";
import { requireFunctionAdmin } from "../functions/admin";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { flushApiUsage } from "./counter";
import { apiDailyCreditLimit, readRollingUsage } from "./notices";

export {
  type ApiApplication,
  type ApiCall,
  countApiCall,
  flushApiUsage,
  USAGE_DAYS,
} from "./counter";
export type { ApiUsageNoticeSettings } from "./notice-model";
export { apiDailyCreditLimit, readApiUsageNotices, saveApiUsageNotices } from "./notices";

export interface UsageRow {
  method: string;
  route: string;
  module: string;
  userId: string;
  applicationId: string;
  applicationName: string;
  done: number;
  failed: number;
}
export interface ApiUsage {
  /** The hours of the span, oldest first; the last one is not over. */
  hours: { hour: string; done: number; failed: number }[];
  rows: UsageRow[];
}

/** The calls of the last hours, the current one included. */
export async function readApiUsage(
  ctx: OrgContext,
  hours: number,
  now = new Date(),
): Promise<ApiUsage> {
  await requireFunctionAdmin(ctx);
  await flushApiUsage();
  const last = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  const span = Array.from({ length: hours }, (_, index) =>
    new Date(last - (hours - 1 - index) * 3_600_000).toISOString(),
  );
  return withOrg(ctx, async (tx) => {
    const end = new Date(last + 3_600_000).toISOString();
    const since = sql`organization_id = ${ctx.orgId} AND bucket >= ${span[0]} AND bucket < ${end}`;
    const byHour = new Map(
      rowsOf(
        await tx.execute(sql`SELECT date_trunc('hour', bucket, 'UTC') AS hour, sum(done) AS done, sum(failed) AS failed
          FROM api_usage WHERE ${since} GROUP BY hour`),
      ).map((row: Row) => [iso(row.hour), { done: Number(row.done), failed: Number(row.failed) }]),
    );
    const rows = rowsOf(
      await tx.execute(sql`
        WITH recent AS (
          SELECT method, route, module, user_id, application_id, application_name, last_call_at, done, failed
          FROM api_usage WHERE ${since}
        ), names AS (
          SELECT DISTINCT ON (application_id) application_id, application_name
          FROM recent ORDER BY application_id, last_call_at DESC NULLS LAST, application_name DESC
        )
        SELECT method, route, module, user_id, application_id, names.application_name,
          sum(done) AS done, sum(failed) AS failed
        FROM recent JOIN names USING (application_id)
        GROUP BY method, route, module, user_id, application_id, names.application_name
        ORDER BY sum(done::bigint + failed) DESC, route, method, module, user_id, application_id`),
    );
    return {
      hours: span.map((hour) => ({ hour, ...(byHour.get(hour) ?? { done: 0, failed: 0 }) })),
      rows: rows.map((row: Row) => ({
        method: String(row.method),
        route: String(row.route),
        module: String(row.module),
        userId: String(row.user_id),
        applicationId: String(row.application_id),
        applicationName: String(row.application_name),
        done: Number(row.done),
        failed: Number(row.failed),
      })),
    };
  });
}

export async function readApiCredits(ctx: OrgContext): Promise<{ used: number; limit: number }> {
  await requireFunctionAdmin(ctx);
  await flushApiUsage();
  const { used } = await withOrg(ctx, (tx) => readRollingUsage(tx, ctx.orgId));
  return { used, limit: apiDailyCreditLimit() };
}
