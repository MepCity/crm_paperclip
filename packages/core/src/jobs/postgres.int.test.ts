import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { systemOrgContext, withOrg } from "../tenancy";
import { createTestOrganization } from "../testing";
import { jobKey, jobOverview, PostgresJobQueue, pruneJobs } from "./postgres";
import { fence, type Job, JobCatalog, JobContractError } from "./types";
import { HandlerRegistry, Worker } from "./worker";

const catalog = new JobCatalog([
  { kind: "work", version: 1, referenceKeys: ["itemId"], retrySafe: true },
  { kind: "send", version: 1, referenceKeys: ["itemId"], retrySafe: false },
]);
const T0 = Date.parse("2026-12-01T09:00:00.000Z");
const MINUTE = 60_000;

describe("PostgresJobQueue", () => {
  let orgId: string;
  let now: number;
  let queue: PostgresJobQueue;
  const enqueue = (key: string, runAt = now, extra: { kind?: string; maxAttempts?: number } = {}) =>
    queue.enqueue(
      { organizationId: orgId },
      {
        kind: extra.kind ?? "work",
        payloadVersion: 1,
        payload: { itemId: key },
        idempotencyKey: key,
        runAt,
        maxAttempts: extra.maxAttempts,
      },
    );
  /** Claims go across organizations; other tests' rows are not of interest here. */
  const claim = async (workerId: string, limit = 100, perOrganization = 100) =>
    (
      await queue.claim({
        workerId,
        limit,
        leaseMs: MINUTE,
        maxRunningPerOrganization: perOrganization,
      })
    ).filter((job) => job.organizationId === orgId);
  const read = async (job: Job) => (await queue.get(job, job.id)) as Job;

  beforeEach(async () => {
    ({
      ctx: { orgId },
    } = await createTestOrganization());
    now = T0;
    queue = new PostgresJobQueue(
      catalog,
      () => now,
      () => 1,
    );
  });

  it("does not hand out work before its time, also to a new process", async () => {
    const job = await enqueue("later", T0 + MINUTE);
    expect(await claim("a")).toEqual([]);
    now += MINUTE;
    const restarted = new PostgresJobQueue(catalog, () => now);
    const [claimed] = (
      await restarted.claim({ workerId: "b", limit: 100, leaseMs: MINUTE })
    ).filter((item) => item.organizationId === orgId);
    expect(claimed).toMatchObject({ id: job.id, attempts: 1, lockedBy: "b" });
  });

  it("gives every job to exactly one of many concurrent workers", async () => {
    for (let index = 0; index < 20; index++) await enqueue(`job-${index}`);
    const batches = await Promise.all(
      Array.from({ length: 5 }, (_, index) => claim(`worker-${index}`, 10)),
    );
    const ids = batches.flat().map((job) => job.id);
    expect(new Set(ids).size).toBe(ids.length);
    const rest = await claim("last");
    expect(new Set([...ids, ...rest.map((job) => job.id)]).size).toBe(20);
  });

  it("bounds the running jobs of one organization", async () => {
    for (let index = 0; index < 5; index++) await enqueue(`job-${index}`);
    expect(await claim("a", 100, 2)).toHaveLength(2);
    expect(await claim("b", 100, 2)).toHaveLength(0);
  });

  it("commits a job with the caller's transaction and drops it with a rollback", async () => {
    await expect(
      withOrg(systemOrgContext(orgId), async () => {
        await enqueue("rolled-back");
        throw new Error("domain write failed");
      }),
    ).rejects.toThrow("domain write failed");
    expect(await claim("a")).toEqual([]);
  });

  it("returns the first job for a repeated key and refuses another payload", async () => {
    const first = await enqueue("same", T0 + MINUTE);
    expect((await enqueue("same", T0 + 5 * MINUTE)).id).toBe(first.id);
    expect((await read(first)).runAt).toBe(T0 + MINUTE);
    await expect(
      queue.enqueue(
        { organizationId: orgId },
        { kind: "work", payloadVersion: 1, payload: { itemId: "other" }, idempotencyKey: "same" },
      ),
    ).rejects.toThrow(JobContractError);
  });

  it("returns the work of a dead worker to the queue and fences the old worker", async () => {
    await enqueue("crash");
    const [lost] = await claim("dead");
    if (!lost) throw new Error("expected a job");
    now += MINUTE - 1;
    await queue.recoverExpired(100);
    expect((await read(lost)).status).toBe("running");
    now += 1;
    await queue.recoverExpired(100);
    expect(await read(lost)).toMatchObject({ status: "queued", lastErrorCode: "lease_expired" });
    expect(await queue.succeed(fence(lost))).toBe(false);
    expect(await queue.renew(fence(lost), MINUTE)).toBe(false);
    now += MINUTE;
    const [again] = await claim("alive");
    expect(again).toMatchObject({ id: lost.id, attempts: 2 });
    if (again) expect(await queue.succeed(fence(again))).toBe(true);
  });

  it("never replays work whose effect cannot be repeated", async () => {
    await enqueue("mail", now, { kind: "send" });
    const [lost] = await claim("dead");
    if (!lost) throw new Error("expected a job");
    now += 2 * MINUTE;
    await queue.recoverExpired(100);
    expect(await read(lost)).toMatchObject({ status: "failed", lastErrorCode: "delivery_unknown" });
  });

  it("backs off between attempts, then fails and shows the failure", async () => {
    const job = await enqueue("flaky", now, { maxAttempts: 2 });
    const [first] = await claim("a");
    if (!first) throw new Error("expected a job");
    await queue.fail(fence(first), { code: "transient", retryable: true });
    expect(await read(job)).toMatchObject({ status: "queued", runAt: T0 + 5000 });
    expect(await claim("a")).toEqual([]);
    now += 5000;
    const [second] = await claim("a");
    if (!second) throw new Error("expected a job");
    await queue.fail(fence(second), { code: "transient", retryable: true });
    expect((await read(job)).status).toBe("failed");
    const overview = await jobOverview(orgId);
    expect(overview.counts.failed).toBe(1);
    expect(overview.failed).toMatchObject([{ id: job.id, lastErrorCode: "transient" }]);
  });

  it("keeps organizations apart", async () => {
    const job = await enqueue("private");
    const other = await createTestOrganization();
    expect(await queue.get({ organizationId: other.ctx.orgId }, job.id)).toBeUndefined();
    expect((await jobOverview(other.ctx.orgId)).counts.queued).toBe(0);
  });

  it("removes finished jobs only after their retention", async () => {
    const job = await enqueue("old");
    const [claimed] = await claim("a");
    if (claimed) await queue.succeed(fence(claimed));
    await pruneJobs(orgId, new Date(T0 + 29 * 86_400_000));
    expect(await queue.get(job, job.id)).toBeDefined();
    await pruneJobs(orgId, new Date(T0 + 31 * 86_400_000));
    expect(await queue.get(job, job.id)).toBeUndefined();
  });

  it("tells the handler once about a failure, also when the last worker died", async () => {
    const job = await enqueue("dies", now, { maxAttempts: 1 });
    await claim("dead");
    now += 2 * MINUTE;
    const failures: string[] = [];
    const worker = new Worker({
      queue,
      catalog,
      workerId: "alive",
      pollMs: 10,
      handlers: new HandlerRegistry([
        {
          kind: "work",
          version: 1,
          isCurrent: async () => true,
          run: async () => {},
          onFailed: async (failed) => {
            if (failed.organizationId === orgId) failures.push(failed.id);
          },
        },
      ]),
    });
    worker.start();
    await expect.poll(() => failures.length, { timeout: 5000 }).toBe(1);
    await expect
      .poll(async () => {
        const [row] = await withOrg(systemOrgContext(orgId), (tx) =>
          tx
            .select({ settledAt: schema.jobs.settledAt })
            .from(schema.jobs)
            .where(and(eq(schema.jobs.organizationId, orgId), eq(schema.jobs.id, job.id))),
        );
        return row?.settledAt;
      })
      .toBeTruthy();
    await worker.stop();
    expect(failures).toEqual([job.id]);
  });

  it("shortens long keys without losing what tells them apart", () => {
    const long = "x".repeat(200);
    expect(jobKey(long, 1)).toHaveLength(64);
    expect(jobKey(long, 1)).not.toBe(jobKey(long, 2));
  });
});
