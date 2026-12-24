import { sql } from "drizzle-orm";
import { iso, rowsOf } from "../approvals/shared";
import {
  addDays,
  DEFAULT_ORGANIZATION_TIME_ZONE,
  startOfZonedDay,
  zonedDay,
  zoneOffsetMinutes,
} from "../format";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { FunctionCategory, RunSource } from "./model";
import type { CallCount, FunctionPeriod, FunctionUsage } from "./periods";

const HOUR = 3_600_000;

/** Where the bars begin, and the end of the last one: full hours or days of the reader's clock. */
export function barsOf(period: FunctionPeriod, now: Date, timeZone: string): number[] {
  const end = now.getTime();
  if (period === "last24") {
    const start = end - 24 * HOUR;
    // Some clocks are half an hour off: their full hours are not those of UTC.
    const offset = zoneOffsetMinutes(start, timeZone) * 60_000;
    const bars = [start];
    for (let at = (Math.floor((start + offset) / HOUR) + 1) * HOUR - offset; at < end; at += HOUR)
      bars.push(at);
    return [...bars, end];
  }
  const days = { last7: 7, last30: 30, last90: 90 }[period];
  const today = zonedDay(now, timeZone);
  return [
    ...Array.from({ length: days }, (_, index) =>
      startOfZonedDay(addDays(today, index + 1 - days), timeZone),
    ),
    end,
  ];
}

export async function functionUsage(
  tx: Transaction,
  ctx: OrgContext,
  period: FunctionPeriod,
  now: Date,
): Promise<FunctionUsage> {
  const bars = barsOf(period, now, ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  const starts = bars.slice(0, -1).map((at) => new Date(at).toISOString());
  const calls = sql`SELECT category, source, status, created_at FROM function_runs
      WHERE organization_id = ${ctx.orgId}
    UNION ALL SELECT category, source, status, created_at FROM deleted_function_runs
      WHERE organization_id = ${ctx.orgId}`;
  const rows = rowsOf(
    await tx.execute(sql`SELECT width_bucket(created_at, ${`{${starts.join(",")}}`}::timestamptz[]) AS bar,
        category, source, count(*) FILTER (WHERE status = 'done') AS done,
        count(*) FILTER (WHERE status = 'failed') AS failed,
        count(*) FILTER (WHERE status IN ('queued', 'running')) AS open
      FROM (${calls}) c
      WHERE created_at >= ${starts[0]}::timestamptz AND created_at <= ${now.toISOString()}::timestamptz
      GROUP BY 1, 2, 3`),
  );
  const none = (): CallCount => ({ done: 0, failed: 0, open: 0 });
  const times = starts.map((from, index) => ({
    from,
    to: iso(new Date(bars[index + 1] ?? 0)),
    ...none(),
  }));
  const categories = new Map<FunctionCategory, CallCount>();
  const sources = new Map<RunSource, CallCount>();
  const total = none();
  for (const row of rows) {
    const category = row.category as FunctionCategory;
    const source = row.source as RunSource;
    if (!categories.has(category)) categories.set(category, none());
    if (!sources.has(source)) sources.set(source, none());
    for (const count of [
      ...[total, times[Number(row.bar) - 1]],
      ...[categories.get(category), sources.get(source)],
    ])
      if (count)
        for (const key of ["done", "failed", "open"] as const) count[key] += Number(row[key]);
  }
  const most = (a: CallCount, b: CallCount) =>
    b.done + b.failed + b.open - (a.done + a.failed + a.open);
  return {
    ...{ period, times, total },
    categories: [...categories].map(([category, count]) => ({ category, ...count })).sort(most),
    sources: [...sources].map(([source, count]) => ({ source, ...count })).sort(most),
  };
}
