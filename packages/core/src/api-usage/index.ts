import { sql } from "drizzle-orm";
import { iso, type Row, rowsOf } from "../approvals/shared";
import { requireFunctionAdmin } from "../functions/service";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";

// Calls are counted in memory and written together, so that a request waits for no extra write
// (ADR 0035). A server that stops without warning loses the calls of the last seconds.

/** Days the counts are kept. */
export const USAGE_DAYS = 7;
const FLUSH_MS = 5_000;
/** Different counts that wait at most; a database that stays away must not fill the memory. */
const MAX_WAITING = 10_000;

export interface ApiCall {
  method: string;
  /** The path with the names of its parameters: `/crm/v2.2/{module}/{recordId}`. */
  route: string;
  module?: string;
  ok: boolean;
}
interface Count {
  ctx: OrgContext;
  hour: string;
  method: string;
  route: string;
  module: string;
  done: number;
  failed: number;
}
interface Waiting {
  counts: Map<string, Count>;
  timer?: NodeJS.Timeout;
  writing: Promise<void>;
}
// Pages and routes are bundled apart; the counts are one.
const key = Symbol.for("crm.apiUsage");
const shared = globalThis as typeof globalThis & { [key]?: Waiting };
shared[key] ??= { counts: new Map(), writing: Promise.resolve() };
const waiting = shared[key];

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

export function countApiCall(ctx: OrgContext, call: ApiCall, now = new Date()): void {
  if (!METHODS.has(call.method)) return;
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString();
  add({
    ctx,
    hour,
    method: call.method,
    route: call.route.slice(0, 200),
    module: (call.module ?? "").slice(0, 100),
    done: call.ok ? 1 : 0,
    failed: call.ok ? 0 : 1,
  });
  if (waiting.timer) return;
  waiting.timer = setTimeout(() => void flushApiUsage(), FLUSH_MS);
  waiting.timer.unref();
}

function add(count: Count): void {
  const id = JSON.stringify([
    count.ctx.orgId,
    count.ctx.userId,
    count.hour,
    count.method,
    count.route,
    count.module,
  ]);
  const known = waiting.counts.get(id);
  if (known) {
    known.done += count.done;
    known.failed += count.failed;
  } else if (waiting.counts.size < MAX_WAITING) waiting.counts.set(id, count);
}

/** Writes what waits. Counts that cannot be written wait for the next time. */
export function flushApiUsage(): Promise<void> {
  clearTimeout(waiting.timer);
  waiting.timer = undefined;
  waiting.writing = waiting.writing.then(write);
  return waiting.writing;
}

async function write(): Promise<void> {
  const byOrg = new Map<string, Count[]>();
  for (const count of waiting.counts.values()) {
    const { orgId } = count.ctx;
    byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), count]);
  }
  waiting.counts.clear();
  for (const counts of byOrg.values()) {
    const [first] = counts;
    if (!first) continue;
    const rows = counts.map(({ ctx, hour, method, route, module, done, failed }) => ({
      user_id: ctx.userId,
      hour,
      method,
      route,
      module,
      done,
      failed,
    }));
    try {
      await withOrg(first.ctx, async (tx) => {
        await tx.execute(sql`
          INSERT INTO api_usage (organization_id, hour, method, route, module, user_id, done, failed)
          SELECT ${first.ctx.orgId}, hour, method, route, module, user_id, done, failed
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r
            (hour timestamptz, method text, route text, module text, user_id text, done integer, failed integer)
          ON CONFLICT (organization_id, hour, method, route, module, user_id) DO UPDATE
          SET done = api_usage.done + EXCLUDED.done, failed = api_usage.failed + EXCLUDED.failed`);
        await tx.execute(sql`
          DELETE FROM api_usage WHERE organization_id = ${first.ctx.orgId}
            AND hour < now() - make_interval(days => ${USAGE_DAYS})`);
      });
    } catch (error) {
      console.error("API usage could not be written", error);
      counts.forEach(add);
    }
  }
}

export interface UsageRow {
  method: string;
  route: string;
  module: string;
  userId: string;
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
    const since = sql`organization_id = ${ctx.orgId} AND hour >= ${span[0]} AND hour <= ${span.at(-1)}`;
    const byHour = new Map(
      rowsOf(
        await tx.execute(sql`SELECT hour, sum(done) AS done, sum(failed) AS failed
          FROM api_usage WHERE ${since} GROUP BY hour`),
      ).map((row: Row) => [iso(row.hour), { done: Number(row.done), failed: Number(row.failed) }]),
    );
    const rows = rowsOf(
      await tx.execute(sql`
        SELECT method, route, module, user_id, sum(done) AS done, sum(failed) AS failed
        FROM api_usage WHERE ${since} GROUP BY method, route, module, user_id
        ORDER BY sum(done + failed) DESC, route, method, module, user_id`),
    );
    return {
      hours: span.map((hour) => ({ hour, ...(byHour.get(hour) ?? { done: 0, failed: 0 }) })),
      rows: rows.map((row: Row) => ({
        method: String(row.method),
        route: String(row.route),
        module: String(row.module),
        userId: String(row.user_id),
        done: Number(row.done),
        failed: Number(row.failed),
      })),
    };
  });
}
