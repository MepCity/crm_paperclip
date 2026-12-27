import { databaseFailureCode, isDatabaseFailure } from "../database-failure";
import {
  fence,
  type Job,
  type JobCatalog,
  JobContractError,
  JobExecutionError,
  type JobFailure,
  type JobFence,
  type JobQueue,
  safeFailure,
} from "./types";

/** How a thrown value counts against its job. */
export function jobFailure(error: unknown): JobFailure {
  if (error instanceof JobContractError) return { code: "invalid_payload", retryable: false };
  return isDatabaseFailure(error)
    ? { code: "database_unavailable", retryable: true }
    : safeFailure(error);
}

export interface HandlerContext {
  readonly organizationId: string;
  readonly job: Job;
  readonly fence: JobFence;
  readonly signal: AbortSignal;
  /** Call before every external effect/checkpoint; domain writes must also match fence. */
  checkpoint(): Promise<void>;
}
export interface JobHandler {
  kind: string;
  version: number;
  /** Recheck resource tenant, connection generation and current authorization. */
  isCurrent(context: HandlerContext): Promise<boolean>;
  run(context: HandlerContext): Promise<void> | Promise<{ runAt: number } | undefined>;
  /** Shows a final failure on the domain row. Must be idempotent; repeated until it succeeds. */
  onFailed?(job: Job): Promise<void>;
}
export class HandlerRegistry {
  private readonly handlers = new Map<string, JobHandler>();
  constructor(handlers: readonly JobHandler[]) {
    for (const handler of handlers) {
      const key = `${handler.kind}:${handler.version}`;
      if (this.handlers.has(key)) throw new Error("Duplicate job handler");
      this.handlers.set(key, handler);
    }
  }
  get(kind: string, version: number): JobHandler | undefined {
    return this.handlers.get(`${kind}:${version}`);
  }
}

/** A durable mailbox lease gate belongs in the future persistence adapter. */
export interface JobGate {
  acquire(job: Job): Promise<(() => void | Promise<void>) | undefined>;
}
/** Process-local exclusion only; deliberately not a distributed mailbox lease. */
export class InMemoryMailboxGate implements JobGate {
  private readonly held = new Set<string>();
  async acquire(job: Job) {
    const key = JSON.stringify([job.organizationId, job.payload.mailboxId ?? job.id]);
    if (this.held.has(key)) return undefined;
    this.held.add(key);
    return () => {
      this.held.delete(key);
    };
  }
}
export type WorkerEvent =
  | "queue_unavailable"
  | "ownership_lost"
  | "forced_stop"
  | "job_failed"
  /** A job waits and uses up no attempt; the detail names it and says why, for the operator. */
  | "job_deferred";
export interface WorkerOptions {
  queue: JobQueue;
  catalog: JobCatalog;
  handlers: HandlerRegistry;
  workerId: string;
  concurrency?: number;
  pollMs?: number;
  leaseMs?: number;
  renewMs?: number;
  drainMs?: number;
  gate?: JobGate;
  cleanup?: () => void | Promise<void>;
  /** Safe classifications only; raw thrown values never leave the worker. */
  onEvent?: (event: WorkerEvent, detail?: string) => void;
}

export class Worker {
  private readonly active = new Map<Promise<void>, AbortController>();
  private readonly gate: JobGate;
  private readonly concurrency: number;
  private readonly leaseMs: number;
  private readonly renewMs: number;
  private stopping = false;
  private forced = false;
  private healthy = false;
  private loop?: Promise<void>;
  private cleanupPromise?: Promise<void>;
  private cleanup(): Promise<void> {
    this.cleanupPromise ??= Promise.resolve().then(() => this.options.cleanup?.());
    return this.cleanupPromise;
  }
  private stoppingPromise?: Promise<{ forced: boolean }>;
  private wake?: () => void;
  constructor(private readonly options: WorkerOptions) {
    this.concurrency = options.concurrency ?? 2;
    this.leaseMs = options.leaseMs ?? 60000;
    this.renewMs = options.renewMs ?? 20000;
    this.gate = options.gate ?? new InMemoryMailboxGate();
    if (
      !Number.isInteger(this.concurrency) ||
      this.concurrency < 1 ||
      this.concurrency > 100 ||
      !Number.isInteger(this.leaseMs) ||
      this.leaseMs < 2 ||
      this.leaseMs > 300000 ||
      !Number.isInteger(this.renewMs) ||
      this.renewMs < 1 ||
      this.renewMs >= this.leaseMs ||
      !Number.isFinite(options.pollMs ?? 5000) ||
      (options.pollMs ?? 5000) < 1 ||
      !Number.isFinite(options.drainMs ?? 30000) ||
      (options.drainMs ?? 30000) < 0 ||
      (options.drainMs ?? 30000) > 30000
    ) {
      throw new Error("Invalid worker limits");
    }
  }
  get ready() {
    return !!this.loop && this.healthy && !this.stopping;
  }
  start(): void {
    if (this.loop || this.stopping) throw new Error("Worker already started or stopped");
    this.loop = this.poll();
  }
  private event(event: WorkerEvent, detail?: string) {
    try {
      if (detail === undefined) this.options.onEvent?.(event);
      else this.options.onEvent?.(event, detail);
    } catch {
      /* Observers cannot interrupt cleanup. */
    }
  }
  private async poll() {
    while (!this.stopping) {
      try {
        await this.options.queue.recoverExpired(100);
        if (this.stopping) break;
        await this.settleFailures();
        if (this.stopping) break;
        const capacity = this.concurrency - this.active.size;
        if (capacity > 0) {
          const jobs = await this.options.queue.claim({
            workerId: this.options.workerId,
            limit: capacity,
            leaseMs: this.leaseMs,
          });
          // A stop during an in-flight claim leaves leases to recovery, without executing effects.
          if (this.stopping) break;
          for (const job of jobs) {
            const controller = new AbortController();
            const task = this.execute(job, controller)
              .catch(() => {
                this.healthy = false;
                this.event("queue_unavailable");
              })
              .finally(() => {
                this.active.delete(task);
                this.wake?.();
              });
            this.active.set(task, controller);
          }
        }
        this.healthy = true;
      } catch {
        this.healthy = false;
        this.event("queue_unavailable");
      }
      if (!this.stopping) await this.pause();
    }
  }
  /** Covers jobs failed here and jobs whose worker died on the last attempt. */
  private async settleFailures() {
    const { queue, handlers } = this.options;
    for (const job of (await queue.unsettledFailures?.(20)) ?? []) {
      try {
        const handler = handlers.get(job.kind, job.payloadVersion);
        // A newer worker may know how to show it; after a day nobody is going to.
        if (
          !this.options.catalog.has(job.kind, job.payloadVersion) &&
          (job.finishedAt ?? 0) > Date.now() - 86_400_000
        )
          continue;
        await handler?.onFailed?.(job);
        await queue.settle?.(job);
        this.event("job_failed");
      } catch {
        this.event("queue_unavailable");
      }
    }
  }
  private pause() {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, this.options.pollMs ?? 5000);
      const self = this;
      function done() {
        clearTimeout(timer);
        self.wake = undefined;
        resolve();
      }
      this.wake = done;
    });
  }
  private async execute(job: Job, controller: AbortController) {
    const owned = fence(job);
    let lost = false;
    let renewing = false;
    let release: (() => void | Promise<void>) | undefined;
    const lose = () => {
      lost = true;
      controller.abort();
      this.event("ownership_lost");
    };
    const heartbeat = setInterval(() => {
      if (renewing || lost || this.forced) return;
      renewing = true;
      void this.options.queue
        .renew(owned, this.leaseMs)
        .then((ok) => {
          if (!ok) lose();
        })
        .catch(lose)
        .finally(() => {
          renewing = false;
        });
    }, this.renewMs);
    controller.signal.addEventListener("abort", () => clearInterval(heartbeat), { once: true });
    const canWrite = () => !lost && !this.forced && !controller.signal.aborted;
    try {
      if (!this.options.catalog.has(job.kind, job.payloadVersion)) {
        // During a rolling update a newer instance queued it: that one, or this one once it is
        // replaced, does the work.
        this.event("job_deferred", `${job.kind}@${job.payloadVersion} ${job.id} handler_missing`);
        await this.options.queue.fail(owned, { code: "handler_missing", retryable: true });
        return;
      }
      this.options.catalog.validate(job.kind, job.payloadVersion, job.payload);
      const handler = this.options.handlers.get(job.kind, job.payloadVersion);
      if (!handler) {
        await this.options.queue.fail(owned, { code: "handler_missing", retryable: false });
        return;
      }
      const context: HandlerContext = {
        organizationId: job.organizationId,
        job,
        fence: owned,
        signal: controller.signal,
        checkpoint: async () => {
          controller.signal.throwIfAborted();
          const current = await handler.isCurrent(context).catch((error: unknown) => {
            if (error instanceof JobExecutionError) throw error;
            throw new JobExecutionError({ code: "transient", retryable: true }, error);
          });
          if (!current) {
            if (canWrite()) await this.options.queue.cancel(owned);
            controller.abort();
          }
          controller.signal.throwIfAborted();
          if (!(await this.options.queue.renew(owned, this.leaseMs))) lose();
          controller.signal.throwIfAborted();
        },
      };
      await context.checkpoint();
      release = await this.gate.acquire(job);
      if (!canWrite()) return;
      if (!release) {
        await this.options.queue.fail(owned, { code: "transient", retryable: true });
        return;
      }
      const continuation = await handler.run(context);
      if (canWrite()) {
        const queue = this.options.queue;
        const saved = continuation
          ? await queue.continueAt?.(owned, continuation.runAt)
          : await queue.succeed(owned);
        if (!saved) lose();
      }
    } catch (error) {
      const database = databaseFailureCode(error);
      if (database) this.event("job_deferred", `${job.kind} ${job.id} database ${database}`);
      if (canWrite()) await this.options.queue.fail(owned, jobFailure(error));
    } finally {
      clearInterval(heartbeat);
      await release?.();
    }
  }
  stop(): Promise<{ forced: boolean }> {
    this.stoppingPromise ??= this.drain();
    return this.stoppingPromise;
  }
  private async drain(): Promise<{ forced: boolean }> {
    this.stopping = true;
    this.wake?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), this.options.drainMs ?? 30000);
    });
    const drained = (async () => {
      await this.loop;
      await Promise.all([...this.active.keys()]);
      await this.cleanup().catch(() => {
        this.forced = true;
        this.event("forced_stop");
      });
      return "drained" as const;
    })();
    const result = await Promise.race([drained, deadline]);
    clearTimeout(timer);
    if (result === "timeout") {
      this.forced = true;
      for (const controller of this.active.values()) controller.abort();
      this.event("forced_stop");
      // Leave unresolved effects leased; expiry recovery decides whether replay is safe.
    }
    if (result === "timeout") void this.cleanup().catch(() => {});
    return { forced: this.forced };
  }
}
