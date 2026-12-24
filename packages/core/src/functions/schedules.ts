import { type SQL, sql } from "drizzle-orm";
import { isoOrNull, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { errorText, NotFoundError, ValidationError } from "../errors";
import {
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
} from "../jobs";
import { getOrganizationTimeZone, memberContext, systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type StoredSchedule, scheduleInputSchema } from "./model";
import { nextOccurrence, type Rhythm } from "./recurrence";
import {
  categoryOf,
  FUNCTION_RUN_JOB_KIND,
  type Functions,
  isFunctionAdmin,
  lastRunOf,
  parseInput,
  requireFunctionAdmin,
  stale,
} from "./service";
import { argumentValues } from "./values";

export const FUNCTION_SCHEDULE_JOB_KIND = "function_schedule";

export const functionJobDefinitions: readonly JobDefinition[] = [
  // What a function wrote before a crash cannot be taken back, so it does not run again.
  { kind: FUNCTION_RUN_JOB_KIND, version: 1, referenceKeys: ["runId"], retrySafe: false },
  /** `dueRef` is the due time in epoch milliseconds: a moved time makes the old job void. */
  {
    kind: FUNCTION_SCHEDULE_JOB_KIND,
    version: 1,
    referenceKeys: ["scheduleId", "dueRef"],
    retrySafe: true,
  },
];

const scheduleRow = (row: Row): StoredSchedule => ({
  id: String(row.id),
  name: String(row.name),
  description: String(row.description),
  functionId: String(row.function_id),
  functionName: String(row.function_name ?? ""),
  startDate: String(row.start_date),
  startTime: String(row.start_time),
  repeat: row.repeat as StoredSchedule["repeat"],
  end: row.end as StoredSchedule["end"],
  active: row.active === true,
  finished: row.finished === true,
  ownerId: String(row.owner_id),
  nextRunAt: isoOrNull(row.next_run_at),
  lastRun: lastRunOf(row),
  revision: Number(row.revision),
  updatedAt: isoOrNull(row.updated_at) ?? "",
});

const SELECT_SCHEDULES = sql`SELECT s.*, f.name AS function_name, r.created_at AS last_at,
    r.status AS last_status
  FROM function_schedules s
  JOIN functions f ON f.organization_id = s.organization_id AND f.id = s.function_id
  LEFT JOIN LATERAL (SELECT created_at, status FROM function_runs
    WHERE organization_id = s.organization_id AND schedule_id = s.id
    ORDER BY due_at DESC LIMIT 1) r ON true`;

/** The next time of a schedule that has made `made` runs; null when it is over. */
function nextRun(rhythm: Rhythm, made: number, after: Date, timeZone: string): Date | null {
  if (rhythm.end.kind === "after" && made >= rhythm.end.count) return null;
  return nextOccurrence(rhythm, after, timeZone);
}

const rhythmOf = ({ startDate, startTime, repeat, end }: Rhythm) =>
  JSON.stringify([
    startDate,
    startTime,
    ...[repeat, end].map((part) => Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))),
  ]);

/** When functions run by themselves (ADR 0032). */
export class FunctionSchedules {
  constructor(
    private readonly options: {
      functions: Pick<Functions, "enqueue">;
      jobQueue: JobQueue;
      now?: () => Date;
    },
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await requireFunctionAdmin(ctx);
    try {
      return await withOrg(ctx, work);
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async read(tx: Transaction, orgId: string, id: string): Promise<StoredSchedule> {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`${SELECT_SCHEDULES} WHERE s.organization_id = ${orgId} AND s.id = ${id}`,
          ),
        )
      : [];
    if (!row) throw new NotFoundError(errorText("scheduleNotFound", "Schedule not found."));
    return scheduleRow(row);
  }

  private async lock(tx: Transaction, orgId: string, id: string): Promise<Row | undefined> {
    if (!isUuid(id)) return undefined;
    return rowsOf(
      await tx.execute(sql`SELECT * FROM function_schedules
        WHERE organization_id = ${orgId} AND id = ${id} FOR UPDATE`),
    )[0];
  }

  list(ctx: OrgContext): Promise<StoredSchedule[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`${SELECT_SCHEDULES} WHERE s.organization_id = ${ctx.orgId}
          ORDER BY lower(s.name), s.id`),
      ).map(scheduleRow),
    );
  }

  get(ctx: OrgContext, id: string): Promise<StoredSchedule> {
    return this.managed(ctx, (tx) => this.read(tx, ctx.orgId, id));
  }

  /** Creates a schedule or replaces `existing`; its runs then have the rights of `ctx`. */
  async save(
    ctx: OrgContext,
    raw: unknown,
    existing?: { id: string; revision: number },
  ): Promise<StoredSchedule> {
    const input = parseInput(scheduleInputSchema, raw);
    if (input.end.kind === "on" && input.end.date < input.startDate)
      throw new ValidationError({ "end.date": ["before_start"] });
    const timeZone = await getOrganizationTimeZone(ctx.orgId);
    return this.managed(ctx, async (tx) => {
      const [fn] = rowsOf(
        await tx.execute(sql`SELECT category FROM functions
          WHERE organization_id = ${ctx.orgId} AND id = ${input.functionId} FOR KEY SHARE`),
      );
      if (fn?.category !== "schedule") throw new ValidationError({ functionId: ["invalid"] });
      const before = existing ? await this.lock(tx, ctx.orgId, existing.id) : undefined;
      if (existing && !before)
        throw new NotFoundError(errorText("scheduleNotFound", "Schedule not found."));
      if (before && Number(before.revision) !== existing?.revision) throw stale();
      // Another rhythm starts to count its runs again.
      const same = before && rhythmOf(scheduleRow(before)) === rhythmOf(input);
      const made = same ? Number(before.runs_made) : 0;
      const next = input.active ? nextRun(input, made, this.now(), timeZone) : null;
      if (input.active && !next)
        throw new ValidationError({
          startDate: [input.repeat.kind === "once" ? "past" : "no_run"],
        });
      const values = sql`${input.name}, ${input.description}, ${input.functionId},
        ${input.startDate}, ${input.startTime}, ${JSON.stringify(input.repeat)}::jsonb,
        ${JSON.stringify(input.end)}::jsonb, ${input.active}, false, ${ctx.userId},
        ${next?.toISOString() ?? null}::timestamptz, ${made}, ${ctx.userId}`;
      const columns = sql`name, description, function_id, start_date, start_time, repeat, "end",
        active, finished, owner_id, next_run_at, runs_made, updated_by`;
      const [row] = rowsOf(
        await tx.execute(
          existing
            ? sql`UPDATE function_schedules SET (${columns}) = ROW(${values}),
                revision = revision + 1, updated_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${existing.id} RETURNING id`
            : sql`INSERT INTO function_schedules (organization_id, created_by, ${columns})
              VALUES (${ctx.orgId}, ${ctx.userId}, ${values}) RETURNING id`,
        ),
      );
      const id = String(row?.id);
      if (next) await this.queueJob(ctx.orgId, id, next);
      return this.read(tx, ctx.orgId, id);
    });
  }

  /** Switches a schedule on or off; times that passed while it was off are left out. */
  async setActive(ctx: OrgContext, id: string, active: boolean): Promise<StoredSchedule> {
    const timeZone = await getOrganizationTimeZone(ctx.orgId);
    return this.managed(ctx, async (tx) => {
      const row = await this.lock(tx, ctx.orgId, id);
      if (!row) throw new NotFoundError(errorText("scheduleNotFound", "Schedule not found."));
      if ((row.active === true) !== active) {
        const next = active
          ? nextRun(scheduleRow(row), Number(row.runs_made), this.now(), timeZone)
          : null;
        if (active && !next)
          throw new ValidationError(
            { active: ["no_run"] },
            errorText("scheduleOver", "This schedule has no run left. Change its times first."),
          );
        await this.set(
          tx,
          ctx.orgId,
          id,
          sql`active = ${active}, next_run_at = ${next?.toISOString() ?? null}::timestamptz,
            updated_by = ${ctx.userId}, updated_at = now(), revision = revision + 1
            ${active ? sql`, owner_id = ${ctx.userId}, finished = false` : sql``}`,
        );
        if (next) await this.queueJob(ctx.orgId, id, next);
      }
      return this.read(tx, ctx.orgId, id);
    });
  }

  private set(tx: Transaction, orgId: string, id: string, values: SQL) {
    return tx.execute(sql`UPDATE function_schedules SET ${values}
      WHERE organization_id = ${orgId} AND id = ${id}`);
  }

  async remove(ctx: OrgContext, id: string): Promise<void> {
    await this.managed(ctx, async (tx) => {
      await this.read(tx, ctx.orgId, id);
      await tx.execute(
        sql`DELETE FROM function_schedules WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      );
    });
  }

  private async queueJob(orgId: string, id: string, due: Date): Promise<void> {
    const at = due.getTime();
    for (let again = 0; ; again++) {
      const job = await this.options.jobQueue.enqueue(
        { organizationId: orgId },
        {
          kind: FUNCTION_SCHEDULE_JOB_KIND,
          payloadVersion: 1,
          payload: { scheduleId: id, dueRef: String(at) },
          idempotencyKey: jobKey("function-schedule", id, String(at), String(again)),
          runAt: at,
        },
      );
      if (job.status === "queued" || job.status === "running") return;
    }
  }

  /**
   * A due time: stores its run and plans the next one in one transaction, so that a time has one
   * run however often its job is delivered. Times that passed meanwhile are made up for by this
   * one run.
   */
  async runDue(orgId: string, id: string, due: Date): Promise<void> {
    const timeZone = await getOrganizationTimeZone(orgId);
    const isDue = (row: Row | undefined): row is Row =>
      row?.active === true && isoOrNull(row.next_run_at) === due.toISOString();
    const found = await withOrg(systemOrgContext(orgId), (tx) => this.lock(tx, orgId, id));
    if (!isDue(found)) return;
    const owner = await memberContext(orgId, String(found.owner_id));
    const allowed = owner !== null && (await isFunctionAdmin(owner));
    await withOrg(systemOrgContext(orgId), async (tx) => {
      const row = await this.lock(tx, orgId, id);
      if (!isDue(row)) return;
      // Somebody else took it over just now: the next attempt asks about this person.
      if (row.owner_id !== found.owner_id)
        throw new JobExecutionError({ code: "transient", retryable: true });
      const schedule = scheduleRow(row);
      const [fn] = rowsOf(
        await tx.execute(sql`SELECT arguments FROM functions
          WHERE organization_id = ${orgId} AND id = ${schedule.functionId}`),
      );
      if (!fn) return;
      if (!allowed) {
        // Nobody answers for it any more: it says so once and waits for an administrator.
        await tx.execute(sql`INSERT INTO function_runs (organization_id, function_id, category, source, status,
            reason, user_id, schedule_id, due_at, created_at, finished_at)
          VALUES (${orgId}, ${schedule.functionId}, ${categoryOf(orgId, schedule.functionId)}, 'schedule', 'failed', 'no_access',
            ${schedule.ownerId}, ${id}, ${due.toISOString()}, ${this.now().toISOString()},
            ${this.now().toISOString()}) ON CONFLICT DO NOTHING`);
        await this.set(
          tx,
          orgId,
          id,
          sql`active = false, next_run_at = NULL, revision = revision + 1`,
        );
        return;
      }
      await this.options.functions.enqueue(tx, orgId, {
        functionId: schedule.functionId,
        source: "schedule",
        userId: schedule.ownerId,
        values: argumentValues(fn.arguments as Parameters<typeof argumentValues>[0], {}).values,
        schedule: { id, due },
      });
      const made = Number(row.runs_made) + 1;
      const now = this.now();
      const next = nextRun(schedule, made, now > due ? now : due, timeZone);
      await this.set(
        tx,
        orgId,
        id,
        sql`runs_made = ${made}, next_run_at = ${next?.toISOString() ?? null}::timestamptz,
          active = ${next !== null}, finished = ${next === null}`,
      );
      if (next) await this.queueJob(orgId, id, next);
    });
  }

  /**
   * Puts every waiting schedule back on the queue. A time still ahead moves when the
   * organization's time zone changed since it was planned.
   */
  async recover(orgId: string): Promise<void> {
    const ctx = systemOrgContext(orgId);
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id FROM function_schedules
          WHERE organization_id = ${orgId} AND active AND next_run_at IS NOT NULL`),
      ),
    );
    if (!rows.length) return;
    const timeZone = await getOrganizationTimeZone(orgId);
    for (const { id } of rows)
      await withOrg(ctx, async (tx) => {
        const row = await this.lock(tx, orgId, String(id));
        if (!row?.active || !row.next_run_at) return;
        const planned = new Date(row.next_run_at as string);
        const now = this.now();
        const next =
          planned > now
            ? (nextRun(scheduleRow(row), Number(row.runs_made), now, timeZone) ?? now)
            : planned;
        if (next.getTime() !== planned.getTime())
          await this.set(tx, orgId, String(id), sql`next_run_at = ${next.toISOString()}`);
        await this.queueJob(orgId, String(id), next);
      });
  }
}

/** The worker's side of schedules and of functions in the background. */
export function createFunctionHandlers(
  functions: Functions,
  schedules: FunctionSchedules,
): JobHandler[] {
  return [
    {
      kind: FUNCTION_RUN_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: ({ organizationId, job: { payload }, signal }) =>
        functions.runQueued(organizationId, payload.runId ?? "", signal),
      onFailed: ({ organizationId, payload }) =>
        functions.interrupted(organizationId, payload.runId ?? ""),
    },
    {
      kind: FUNCTION_SCHEDULE_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: ({ organizationId, job: { payload } }) =>
        schedules.runDue(
          organizationId,
          payload.scheduleId ?? "",
          new Date(Number(payload.dueRef)),
        ),
      // `recover` puts it back on the queue: the time is still waiting for its run.
    },
  ];
}
