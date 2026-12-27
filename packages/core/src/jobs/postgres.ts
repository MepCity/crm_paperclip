import { createHash } from "node:crypto";
import { schema } from "@crm/db";
import { and, desc, eq, inArray, lt, type SQL, sql } from "drizzle-orm";
import { getDb } from "../database";
import { systemOrgContext, withOrg } from "../tenancy";
import {
  deferredDelay,
  type EnqueueJob,
  type Job,
  type JobCatalog,
  JobContractError,
  type JobErrorCode,
  JobExecutionError,
  type JobFailure,
  type JobFence,
  type JobPayload,
  type JobQueue,
  type JobStatus,
  positiveInteger,
  retryDelay,
  safeFailure,
  validateOpaque,
} from "./types";

type JobRow = typeof schema.jobs.$inferSelect;

const time = (value: Date | string | null) => (value === null ? null : new Date(value).getTime());

function mapJob(row: JobRow): Job {
  return {
    organizationId: row.organizationId,
    id: row.id,
    kind: row.kind,
    payloadVersion: row.payloadVersion,
    payload: row.payload as JobPayload,
    idempotencyKey: row.idempotencyKey,
    status: row.status as JobStatus,
    runAt: time(row.runAt) as number,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lockedBy: row.lockedBy,
    leaseToken: row.leaseToken,
    leaseExpiresAt: time(row.leaseExpiresAt),
    createdAt: time(row.createdAt) as number,
    updatedAt: time(row.updatedAt) as number,
    finishedAt: time(row.finishedAt),
    lastErrorCode: row.lastErrorCode as JobErrorCode | null,
    lastErrorAt: time(row.lastErrorAt),
  };
}

/** Rows of the claim functions arrive with SQL column names. */
function mapRaw(row: Record<string, unknown>): Job {
  const camel = Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value,
    ]),
  );
  return mapJob(camel as unknown as JobRow);
}

/** An idempotency key of any length: a key over the 128-character limit is replaced by its hash. */
export function jobKey(...parts: readonly (string | number)[]): string {
  const key = parts.join("_").replace(/[^A-Za-z0-9_-]/g, "-");
  return key.length <= 128 ? key : createHash("sha256").update(parts.join("\0")).digest("hex");
}

/**
 * The durable queue of ADR 0010. `enqueue` joins the caller's `withOrg` transaction, so the domain
 * change and its job commit together. Without `clock` the database clock decides what is due.
 */
export class PostgresJobQueue implements JobQueue {
  constructor(
    private readonly catalog: JobCatalog,
    private readonly clock?: () => number,
    private readonly random: () => number = Math.random,
    private readonly mailLane?: boolean,
  ) {}

  private at(): SQL {
    return this.clock
      ? sql`${new Date(this.clock()).toISOString()}::timestamptz`
      : sql`clock_timestamp()`;
  }
  private clockArgument(): string | null {
    return this.clock ? new Date(this.clock()).toISOString() : null;
  }

  async enqueue(context: { organizationId: string }, input: EnqueueJob): Promise<Job> {
    const organizationId = validateOpaque(context.organizationId);
    validateOpaque(input.idempotencyKey);
    const payload = this.catalog.validate(input.kind, input.payloadVersion, input.payload);
    const maxAttempts = positiveInteger(input.maxAttempts ?? 5);
    if (input.runAt !== undefined && !Number.isFinite(input.runAt))
      throw new JobContractError("invalid_input");
    const { retrySafe } = this.catalog.definition(input.kind, input.payloadVersion);
    return withOrg(systemOrgContext(organizationId), async (tx) => {
      const [created] = await tx
        .insert(schema.jobs)
        .values({
          organizationId,
          kind: input.kind,
          payloadVersion: input.payloadVersion,
          payload,
          idempotencyKey: input.idempotencyKey,
          runAt: input.runAt === undefined ? this.at() : new Date(input.runAt),
          maxAttempts,
          retrySafe,
          createdAt: this.at(),
          updatedAt: this.at(),
        })
        .onConflictDoNothing()
        .returning();
      if (created) return mapJob(created);
      const [existing] = await tx
        .select()
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.organizationId, organizationId),
            eq(schema.jobs.kind, input.kind),
            eq(schema.jobs.idempotencyKey, input.idempotencyKey),
          ),
        );
      const sorted = (value: unknown) =>
        JSON.stringify(Object.entries(value as object).sort(([a], [b]) => a.localeCompare(b)));
      if (
        !existing ||
        existing.payloadVersion !== input.payloadVersion ||
        sorted(existing.payload) !== sorted(payload)
      )
        throw new JobContractError("enqueue_conflict");
      return mapJob(existing);
    });
  }

  async get(context: { organizationId: string }, id: string): Promise<Job | undefined> {
    return withOrg(systemOrgContext(context.organizationId), async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.jobs)
        .where(and(eq(schema.jobs.organizationId, context.organizationId), eq(schema.jobs.id, id)));
      return row ? mapJob(row) : undefined;
    });
  }

  async claim(input: {
    workerId: string;
    limit: number;
    leaseMs: number;
    maxRunningPerOrganization?: number;
  }): Promise<Job[]> {
    validateOpaque(input.workerId);
    positiveInteger(input.limit);
    positiveInteger(input.leaseMs, 300000);
    const perOrganization = positiveInteger(input.maxRunningPerOrganization ?? 2);
    const result = await getDb().execute(
      sql`select * from jobs_claim(${input.workerId}, ${input.limit}, ${input.leaseMs}, ${perOrganization}, ${this.clockArgument()}::timestamptz${this.mailLane === undefined ? sql`` : sql`, ${this.mailLane}`})`,
    );
    return result.rows.map(mapRaw).sort((a, b) => a.runAt - b.runAt || a.id.localeCompare(b.id));
  }

  async recoverExpired(limit: number): Promise<number> {
    positiveInteger(limit);
    const result = await getDb().execute(
      sql`select jobs_recover_expired(${limit}, ${this.clockArgument()}::timestamptz) as recovered`,
    );
    return Number((result.rows[0] as { recovered: number }).recovered);
  }

  async unsettledFailures(limit: number): Promise<Job[]> {
    positiveInteger(limit);
    const result = await getDb().execute(sql`select * from jobs_unsettled_failures(${limit})`);
    return result.rows.map(mapRaw);
  }

  async settle(job: Pick<Job, "organizationId" | "id">): Promise<void> {
    await withOrg(systemOrgContext(job.organizationId), (tx) =>
      tx
        .update(schema.jobs)
        .set({ settledAt: this.at() })
        .where(and(eq(schema.jobs.organizationId, job.organizationId), eq(schema.jobs.id, job.id))),
    );
  }

  private owned(fence: JobFence) {
    return and(
      eq(schema.jobs.organizationId, fence.organizationId),
      eq(schema.jobs.id, fence.id),
      eq(schema.jobs.status, "running"),
      eq(schema.jobs.lockedBy, fence.lockedBy),
      eq(schema.jobs.leaseToken, fence.leaseToken),
      sql`${schema.jobs.leaseExpiresAt} > ${this.at()}`,
    );
  }

  private async change(
    fence: JobFence,
    values: (row: JobRow) => Record<string, unknown>,
  ): Promise<boolean> {
    return withOrg(systemOrgContext(fence.organizationId), async (tx) => {
      const [row] = await tx.select().from(schema.jobs).where(this.owned(fence)).for("update");
      if (!row) return false;
      await tx
        .update(schema.jobs)
        .set({ updatedAt: this.at(), ...values(row) })
        .where(and(eq(schema.jobs.organizationId, row.organizationId), eq(schema.jobs.id, row.id)));
      return true;
    });
  }

  private finished(status: JobStatus) {
    return {
      status,
      finishedAt: this.at(),
      lockedBy: null,
      leaseToken: null,
      leaseExpiresAt: null,
    };
  }

  renew(fence: JobFence, leaseMs: number): Promise<boolean> {
    positiveInteger(leaseMs, 300000);
    return this.change(fence, () => ({
      leaseExpiresAt: sql`${this.at()} + make_interval(secs => ${leaseMs / 1000})`,
    }));
  }
  succeed(fence: JobFence): Promise<boolean> {
    return this.change(fence, () => this.finished("succeeded"));
  }
  cancel(fence: JobFence): Promise<boolean> {
    return this.change(fence, () => ({
      ...this.finished("cancelled"),
      lastErrorCode: "connection_cancelled",
      lastErrorAt: this.at(),
    }));
  }
  continueAt(fence: JobFence, runAt: number): Promise<boolean> {
    return this.change(fence, () => ({
      status: "queued",
      attempts: 0,
      runAt: new Date(runAt),
      lockedBy: null,
      leaseToken: null,
      leaseExpiresAt: null,
      lastErrorCode: null,
      lastErrorAt: null,
    }));
  }

  fail(fence: JobFence, input: JobFailure): Promise<boolean> {
    const failure = safeFailure(new JobExecutionError(input));
    return this.change(fence, (row) => {
      const error = { lastErrorCode: failure.code, lastErrorAt: this.at() };
      const wait = failure.retryable
        ? deferredDelay(failure.code, {
            code: row.lastErrorCode,
            runAt: row.runAt.getTime(),
            errorAt: row.lastErrorAt?.getTime() ?? null,
          })
        : undefined;
      if (wait !== undefined)
        return {
          status: "queued",
          attempts: row.attempts - 1,
          runAt: new Date((this.clock?.() ?? Date.now()) + wait),
          lockedBy: null,
          leaseToken: null,
          leaseExpiresAt: null,
          ...error,
        };
      if (!failure.retryable || row.attempts >= row.maxAttempts)
        return { ...this.finished("failed"), ...error };
      const now = this.clock?.() ?? Date.now();
      const runAt = Math.max(
        now + retryDelay(row.attempts, this.random),
        failure.retryAfter ?? now,
      );
      return {
        status: "queued",
        runAt: new Date(runAt),
        lockedBy: null,
        leaseToken: null,
        leaseExpiresAt: null,
        ...error,
      };
    });
  }
}

export interface JobOverview {
  counts: Record<JobStatus, number>;
  failed: Job[];
}

/** What an administrator sees: totals of the kept jobs and the latest failures. */
export async function jobOverview(orgId: string, limit = 50): Promise<JobOverview> {
  return withOrg(systemOrgContext(orgId), async (tx) => {
    const totals = await tx
      .select({ status: schema.jobs.status, total: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(eq(schema.jobs.organizationId, orgId))
      .groupBy(schema.jobs.status);
    const failed = await tx
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.organizationId, orgId), eq(schema.jobs.status, "failed")))
      .orderBy(desc(schema.jobs.finishedAt))
      .limit(limit);
    const counts = { queued: 0, running: 0, succeeded: 0, failed: 0, cancelled: 0 };
    for (const row of totals) counts[row.status as JobStatus] = row.total;
    return { counts, failed: failed.map(mapJob) };
  });
}

/** Finished work is kept 30 days, failures 90; the domain rows keep the history itself. */
export async function pruneJobs(orgId: string, now = new Date()): Promise<void> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000);
  await withOrg(systemOrgContext(orgId), async (tx) => {
    const own = eq(schema.jobs.organizationId, orgId);
    await tx
      .delete(schema.jobs)
      .where(
        and(
          own,
          inArray(schema.jobs.status, ["succeeded", "cancelled"]),
          lt(schema.jobs.finishedAt, before(30)),
        ),
      );
    await tx
      .delete(schema.jobs)
      .where(
        and(
          own,
          eq(schema.jobs.status, "failed"),
          lt(schema.jobs.finishedAt, before(90)),
          sql`${schema.jobs.settledAt} is not null`,
        ),
      );
  });
}
