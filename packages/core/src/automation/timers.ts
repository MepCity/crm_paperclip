import { sql } from "drizzle-orm";
import { iso, rowsOf } from "../approvals/shared";
import { automationTx } from "./database";

export type TimerPayload = Readonly<Record<string, string>>;
export interface Timer {
  key: string;
  runAt: Date;
  payload: TimerPayload;
}

/**
 * "Run this at time T", surviving a restart. The handler may see a timer more than once and must
 * tolerate it. This is all the automation engine needs from a job runner.
 */
export interface TimerPort {
  /** A timer with the same key is replaced. */
  schedule(orgId: string, timers: readonly Timer[]): Promise<void>;
  cancel(orgId: string, keys: readonly string[]): Promise<void>;
  /** Hands every due timer to `handler`; returns how many there were. */
  runDue(
    orgId: string,
    now: Date,
    handler: (timer: Timer) => Promise<void>,
    limit?: number,
  ): Promise<number>;
}

const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

export const postgresTimers: TimerPort = {
  async schedule(orgId, timers) {
    for (let start = 0; start < timers.length; start += 500) {
      const rows = timers.slice(start, start + 500).map((timer) => ({
        key: timer.key,
        run_at: timer.runAt.toISOString(),
        payload: timer.payload,
      }));
      await automationTx(orgId, (tx) =>
        tx.execute(sql`INSERT INTO automation_timers (organization_id, key, run_at, payload)
          SELECT ${orgId}, t.key, t.run_at, t.payload
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
            AS t(key text, run_at timestamptz, payload jsonb)
          ORDER BY t.key
          ON CONFLICT (organization_id, key) DO UPDATE SET run_at = excluded.run_at,
            payload = excluded.payload, attempts = 0, claimed_until = NULL, last_error = NULL`),
      );
    }
  },

  async cancel(orgId, keys) {
    if (keys.length === 0) return;
    await automationTx(orgId, (tx) =>
      tx.execute(sql`DELETE FROM automation_timers WHERE organization_id = ${orgId}
        AND key IN (SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`),
    );
  },

  async runDue(orgId, now, handler, limit = 50) {
    const claimed = rowsOf(
      await automationTx(orgId, (tx) =>
        tx.execute(sql`UPDATE automation_timers SET attempts = attempts + 1,
            claimed_until = ${new Date(now.getTime() + LEASE_MS).toISOString()}::timestamptz
          WHERE organization_id = ${orgId} AND key IN (
            SELECT key FROM automation_timers
            WHERE organization_id = ${orgId} AND run_at <= ${now.toISOString()}::timestamptz
              AND attempts < ${MAX_ATTEMPTS}
              AND (claimed_until IS NULL OR claimed_until < ${now.toISOString()}::timestamptz)
            ORDER BY run_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
          RETURNING key, run_at, payload, attempts`),
      ),
    );
    for (const row of claimed) {
      const key = String(row.key);
      const runAt = iso(row.run_at);
      // A handler that scheduled the same key again changed its time: that timer stays.
      const mine = sql`organization_id = ${orgId} AND key = ${key} AND run_at = ${runAt}::timestamptz
        AND claimed_until IS NOT NULL`;
      try {
        await handler({ key, runAt: new Date(runAt), payload: row.payload as TimerPayload });
        await automationTx(orgId, (tx) =>
          tx.execute(sql`DELETE FROM automation_timers WHERE ${mine}`),
        );
      } catch (error) {
        console.error("Automation timer failed", error);
        const retry = new Date(now.getTime() + 60_000 * 2 ** Number(row.attempts));
        await automationTx(orgId, (tx) =>
          tx.execute(sql`UPDATE automation_timers SET claimed_until = NULL,
              run_at = ${retry.toISOString()}::timestamptz,
              last_error = ${error instanceof Error ? error.message : String(error)}
            WHERE ${mine}`),
        );
      }
    }
    return claimed.length;
  },
};
