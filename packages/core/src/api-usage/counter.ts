import { sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { checkApiUsageNotices, lockApiUsageNotices, lockUsageFlush } from "./notices";

// Calls are counted in memory and written together, so that a request waits for no extra write
// (ADR 0035). A server that stops without warning loses the calls of the last seconds.

/** Days the counts are kept. */
export const USAGE_DAYS = 7;
const FLUSH_MS = 5_000;
/** Different counts that wait at most; a database that stays away must not fill the memory. */
const MAX_WAITING = 10_000;

export interface ApiApplication {
  id: string;
  name: string;
}

export interface ApiCall {
  method: string;
  /** The path with the names of its parameters: `/crm/v2.2/{module}/{recordId}`. */
  route: string;
  module?: string;
  ok: boolean;
  application?: ApiApplication;
}
interface Count {
  ctx: OrgContext;
  bucket: string;
  lastCallAt: number;
  application: ApiApplication;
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
  const lastCallAt = now.getTime();
  const bucket = new Date(Math.floor(lastCallAt / 60_000) * 60_000).toISOString();
  add({
    ctx,
    bucket,
    lastCallAt,
    application: call.application ?? { id: "crm", name: "" },
    method: call.method,
    route: call.route.slice(0, 200),
    module: (call.module ?? "").slice(0, 100),
    done: call.ok ? 1 : 0,
    failed: call.ok ? 0 : 1,
  });
  scheduleFlush();
}

function scheduleFlush(): void {
  if (waiting.timer || !waiting.counts.size) return;
  waiting.timer = setTimeout(() => void flushApiUsage(), FLUSH_MS);
  waiting.timer.unref();
}

function add(count: Count): void {
  const id = JSON.stringify([
    count.ctx.orgId,
    count.ctx.userId,
    count.bucket,
    count.application.id,
    count.method,
    count.route,
    count.module,
  ]);
  const known = waiting.counts.get(id);
  if (known) {
    if (count.lastCallAt >= known.lastCallAt) {
      known.lastCallAt = count.lastCallAt;
      known.application = count.application;
    }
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
    const counts = byOrg.get(orgId);
    if (counts) counts.push(count);
    else byOrg.set(orgId, [count]);
  }
  waiting.counts.clear();
  for (const counts of byOrg.values()) {
    const [first] = counts;
    if (!first) continue;
    const rows = counts.map(
      ({ ctx, bucket, lastCallAt, application, method, route, module, done, failed }) => ({
        user_id: ctx.userId,
        bucket,
        last_call_at: new Date(lastCallAt).toISOString(),
        application_id: application.id,
        application_name: application.name,
        method,
        route,
        module,
        done,
        failed,
      }),
    );
    try {
      await withOrg(first.ctx, async (tx) => {
        await lockUsageFlush(tx, first.ctx.orgId);
        await tx.execute(sql`
          INSERT INTO api_usage
            (organization_id, bucket, method, route, module, user_id, application_id, application_name, last_call_at, done, failed)
          SELECT ${first.ctx.orgId}, bucket, method, route, module, user_id, application_id, application_name, last_call_at, done, failed
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r
            (bucket timestamptz, method text, route text, module text, user_id text,
             application_id text, application_name text, last_call_at timestamptz, done integer, failed integer)
          ORDER BY bucket, method, route, module, user_id, application_id
          ON CONFLICT (organization_id, bucket, method, route, module, user_id, application_id)
          DO UPDATE SET done = api_usage.done + EXCLUDED.done, failed = api_usage.failed + EXCLUDED.failed,
            last_call_at = greatest(api_usage.last_call_at, EXCLUDED.last_call_at),
            application_name = CASE WHEN api_usage.last_call_at > EXCLUDED.last_call_at
              THEN api_usage.application_name ELSE EXCLUDED.application_name END`);
        await tx.execute(sql`
          DELETE FROM api_usage WHERE organization_id = ${first.ctx.orgId}
            AND bucket < now() - make_interval(days => ${USAGE_DAYS})`);
        const notices = await lockApiUsageNotices(tx, first.ctx.orgId);
        if (notices) await checkApiUsageNotices(tx, first.ctx, notices, counts);
      });
    } catch (error) {
      console.error("API usage could not be written", error);
      counts.forEach(add);
      scheduleFlush();
    }
  }
}
