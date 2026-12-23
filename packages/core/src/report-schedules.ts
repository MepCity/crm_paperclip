import { sql } from "drizzle-orm";
import { ValidationError } from "./errors";
import { addDays, zonedDateTime, zonedDateTimeToInstant } from "./format";
import { type Job, type JobDefinition, type JobHandler, type JobQueue, jobKey } from "./jobs";
import { getOrganizationTimeZone, type OrgContext, systemOrgContext, withOrg } from "./tenancy";
import type { Transaction } from "./tenancy/types";

/**
 * Scheduled reports (A5-20). A schedule is stored per saved report and runs on the job queue of
 * ADR 0010. Reports leave the system only by e-mail; scheduled work has no mail account to send
 * from, so every run is recorded as not sent, with that reason, instead of claiming a delivery.
 */
export const REPORT_SCHEDULE_JOB_KIND = "report_schedule";
export const reportScheduleJobDefinitions: readonly JobDefinition[] = [
  {
    kind: REPORT_SCHEDULE_JOB_KIND,
    version: 1,
    referenceKeys: ["reportRef", "dueRef"],
    retrySafe: true,
  },
];

export type ReportFrequency = "daily" | "weekly" | "monthly";
export interface ReportScheduleInput {
  frequency: ReportFrequency;
  /** `HH:MM` in the organization's time zone. */
  time: string;
  /** Sunday 0 … Saturday 6; weekly only. */
  weekday?: number | null;
  /** 1–31; a shorter month runs on its last day. Monthly only. */
  monthDay?: number | null;
  recipients: readonly string[];
  active: boolean;
}
export interface ReportRun {
  dueAt: string;
  ranAt: string;
  outcome: "sent" | "not_sent" | "failed";
  reason: string | null;
}
export interface ReportSchedule extends ReportScheduleInput {
  reportId: string;
  nextRunAt: string | null;
  runs: readonly ReportRun[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 20;

export function validateScheduleInput(input: ReportScheduleInput): ReportScheduleInput {
  const errors: Record<string, string[]> = {};
  if (!["daily", "weekly", "monthly"].includes(input.frequency))
    errors.frequency = ["Choose daily, weekly or monthly."];
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) errors.time = ["Enter a time as HH:MM."];
  if (
    input.frequency === "weekly" &&
    !(Number.isInteger(input.weekday) && (input.weekday ?? -1) >= 0 && (input.weekday ?? 7) <= 6)
  )
    errors.weekday = ["Choose a day of the week."];
  if (
    input.frequency === "monthly" &&
    !(
      Number.isInteger(input.monthDay) &&
      (input.monthDay ?? 0) >= 1 &&
      (input.monthDay ?? 32) <= 31
    )
  )
    errors.monthDay = ["Choose a day of the month."];
  const recipients = [...new Set(input.recipients.map((item) => item.trim()).filter(Boolean))];
  if (recipients.length === 0) errors.recipients = ["Add at least one e-mail address."];
  else if (recipients.length > MAX_RECIPIENTS)
    errors.recipients = [`Add at most ${MAX_RECIPIENTS} e-mail addresses.`];
  else if (recipients.some((item) => !EMAIL.test(item) || item.length > 254))
    errors.recipients = ["Enter valid e-mail addresses."];
  if (typeof input.active !== "boolean") errors.active = ["Choose whether it runs."];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    frequency: input.frequency,
    time: input.time,
    weekday: input.frequency === "weekly" ? (input.weekday ?? null) : null,
    monthDay: input.frequency === "monthly" ? (input.monthDay ?? null) : null,
    recipients,
    active: input.active,
  };
}

const lastDayOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The first run strictly after `after`, at the schedule's wall time in `timeZone`. */
export function nextRunAfter(
  schedule: Pick<ReportScheduleInput, "frequency" | "time" | "weekday" | "monthDay">,
  after: Date,
  timeZone: string,
): Date {
  let day = zonedDateTime(after, timeZone).date;
  for (let step = 0; step < 400; step++, day = addDays(day, 1)) {
    const [year, month, date] = day.split("-").map(Number) as [number, number, number];
    if (
      schedule.frequency === "weekly" &&
      new Date(Date.UTC(year, month - 1, date)).getUTCDay() !== schedule.weekday
    )
      continue;
    if (
      schedule.frequency === "monthly" &&
      date !== Math.min(schedule.monthDay ?? 1, lastDayOfMonth(year, month))
    )
      continue;
    const at = zonedDateTimeToInstant(day, schedule.time, timeZone);
    if (at && at.getTime() > after.getTime()) return at;
  }
  throw new RangeError("No next run");
}

type Row = Record<string, unknown>;
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

function project(row: Row, runs: readonly Row[]): ReportSchedule {
  return {
    reportId: String(row.report_id),
    frequency: row.frequency as ReportFrequency,
    time: String(row.time_of_day),
    weekday: row.weekday === null ? null : Number(row.weekday),
    monthDay: row.month_day === null ? null : Number(row.month_day),
    recipients: row.recipients as string[],
    active: row.active === true,
    nextRunAt: iso(row.next_run_at),
    runs: runs.map((run) => ({
      dueAt: iso(run.due_at) ?? "",
      ranAt: iso(run.ran_at) ?? "",
      outcome: run.outcome as ReportRun["outcome"],
      reason: run.reason === null ? null : String(run.reason),
    })),
  };
}

const enqueueRun = (queue: JobQueue, orgId: string, reportId: string, at: Date) => {
  const due = String(Math.floor(at.getTime() / 1000));
  return queue.enqueue(
    { organizationId: orgId },
    {
      kind: REPORT_SCHEDULE_JOB_KIND,
      payloadVersion: 1,
      payload: { reportRef: reportId, dueRef: due },
      idempotencyKey: jobKey("report", reportId, due),
      runAt: at.getTime(),
    },
  );
};

export interface ReportScheduleDeps {
  jobQueue: JobQueue;
  now?: () => Date;
  /** Whether the report still exists. While it is in the bin its runs are left out. */
  isReportOpen?: (ctx: OrgContext, reportId: string) => Promise<boolean>;
}

/** Notes what a due run did (unless the report is in the bin) and queues the one after it. */
async function finishRun(
  tx: Transaction,
  deps: ReportScheduleDeps,
  orgId: string,
  reportId: string,
  due: Date,
  result: Pick<ReportRun, "outcome" | "reason"> | null,
): Promise<void> {
  const { rows } = await tx.execute(sql`
    SELECT * FROM report_schedules
    WHERE organization_id = ${orgId} AND report_id = ${reportId} FOR UPDATE`);
  const row = rows[0] as Row | undefined;
  if (!row?.active || iso(row.next_run_at) !== due.toISOString()) return;
  if (result)
    await tx.execute(sql`
      INSERT INTO report_schedule_runs (organization_id, report_id, due_at, outcome, reason)
      VALUES (${orgId}, ${reportId}, ${due.toISOString()}, ${result.outcome}, ${result.reason})
      ON CONFLICT DO NOTHING`);
  const clock = deps.now?.() ?? new Date();
  const next = nextRunAfter(
    project(row, []),
    clock > due ? clock : due,
    await getOrganizationTimeZone(orgId),
  );
  await tx.execute(sql`
    UPDATE report_schedules SET next_run_at = ${next.toISOString()}
    WHERE organization_id = ${orgId} AND report_id = ${reportId}`);
  await enqueueRun(deps.jobQueue, orgId, reportId, next);
}

export function createReportScheduleStore(deps: ReportScheduleDeps) {
  const now = () => deps.now?.() ?? new Date();
  async function get(ctx: OrgContext, reportId: string): Promise<ReportSchedule | null> {
    return withOrg(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`
        SELECT * FROM report_schedules WHERE organization_id = ${ctx.orgId} AND report_id = ${reportId}`);
      if (!rows[0]) return null;
      const runs = await tx.execute(sql`
        SELECT * FROM report_schedule_runs
        WHERE organization_id = ${ctx.orgId} AND report_id = ${reportId}
        ORDER BY due_at DESC LIMIT 10`);
      return project(rows[0] as Row, runs.rows as Row[]);
    });
  }
  return {
    get,
    /** The saved reports that have a schedule. */
    async scheduledIds(ctx: OrgContext): Promise<Set<string>> {
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(
          sql`SELECT report_id FROM report_schedules WHERE organization_id = ${ctx.orgId}`,
        ),
      );
      return new Set((rows as Row[]).map((row) => String(row.report_id)));
    },
    /** Stores the schedule and queues its next run in the same transaction. */
    async save(ctx: OrgContext, reportId: string, raw: ReportScheduleInput) {
      const input = validateScheduleInput(raw);
      const timeZone = await getOrganizationTimeZone(ctx.orgId);
      const next = input.active ? nextRunAfter(input, now(), timeZone) : null;
      await withOrg(ctx, async (tx) => {
        await tx.execute(sql`
          INSERT INTO report_schedules (organization_id, report_id, frequency, time_of_day, weekday,
            month_day, recipients, active, next_run_at, created_by, updated_at)
          VALUES (${ctx.orgId}, ${reportId}, ${input.frequency}, ${input.time}, ${input.weekday ?? null},
            ${input.monthDay ?? null}, ${JSON.stringify(input.recipients)}::jsonb, ${input.active},
            ${next?.toISOString() ?? null}, ${ctx.userId}, now())
          ON CONFLICT (organization_id, report_id) DO UPDATE SET frequency = excluded.frequency,
            time_of_day = excluded.time_of_day, weekday = excluded.weekday,
            month_day = excluded.month_day, recipients = excluded.recipients,
            active = excluded.active, next_run_at = excluded.next_run_at, updated_at = now()`);
        if (next) await enqueueRun(deps.jobQueue, ctx.orgId, reportId, next);
      });
      return get(ctx, reportId);
    },
    async remove(ctx: OrgContext, reportId: string) {
      await withOrg(ctx, (tx) =>
        tx.execute(sql`
          DELETE FROM report_schedules WHERE organization_id = ${ctx.orgId} AND report_id = ${reportId}`),
      );
    },
    /**
     * Queues the next run of every active schedule again; enqueueing is idempotent. A run still
     * ahead moves when the organization's time zone changed since it was planned.
     */
    async recover(orgId: string) {
      const ctx = systemOrgContext(orgId);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT * FROM report_schedules
          WHERE organization_id = ${orgId} AND active AND next_run_at IS NOT NULL`),
      );
      if (rows.length === 0) return;
      const timeZone = await getOrganizationTimeZone(orgId);
      for (const row of rows as Row[]) {
        const planned = new Date(row.next_run_at as string);
        const reportId = String(row.report_id);
        const right = planned > now() ? nextRunAfter(project(row, []), now(), timeZone) : planned;
        if (right.getTime() !== planned.getTime())
          await withOrg(ctx, (tx) =>
            tx.execute(sql`
              UPDATE report_schedules SET next_run_at = ${right.toISOString()}
              WHERE organization_id = ${orgId} AND report_id = ${reportId} AND next_run_at = ${planned.toISOString()}`),
          );
        await enqueueRun(deps.jobQueue, orgId, reportId, right);
      }
    },
  };
}

/**
 * Runs one due schedule: records the run and queues the next one. A run whose time no longer
 * matches the schedule (it was changed or switched off) does nothing.
 */
export function createReportScheduleHandler(deps: ReportScheduleDeps): JobHandler {
  return {
    kind: REPORT_SCHEDULE_JOB_KIND,
    version: 1,
    isCurrent: async () => true,
    async run(context) {
      await context.checkpoint();
      const orgId = context.organizationId;
      const { reportRef, dueRef } = context.job.payload;
      if (!reportRef || !dueRef) return;
      const due = new Date(Number(dueRef) * 1000);
      const ctx = systemOrgContext(orgId);
      const open = (await deps.isReportOpen?.(ctx, reportRef)) ?? true;
      await withOrg(ctx, (tx) =>
        finishRun(
          tx,
          deps,
          orgId,
          reportRef,
          due,
          open ? { outcome: "not_sent", reason: "no_mail_account" } : null,
        ),
      );
    },
    async onFailed(job: Job) {
      const { reportRef, dueRef } = job.payload;
      if (!reportRef || !dueRef) return;
      // The next run is planned here too: otherwise one failure would end the schedule for good.
      await withOrg(systemOrgContext(job.organizationId), (tx) =>
        finishRun(tx, deps, job.organizationId, reportRef, new Date(Number(dueRef) * 1000), {
          outcome: "failed",
          reason: job.lastErrorCode ?? "internal",
        }),
      );
    },
  };
}
