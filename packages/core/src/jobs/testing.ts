import type { PostgresJobQueue } from "./postgres";
import { fence, type JobCatalog, type JobFailure } from "./types";
import { type HandlerContext, type JobHandler, jobFailure } from "./worker";

/**
 * Runs one organization's due jobs to the end as a worker would, one after the other and on the
 * test's clock. Tests only.
 */
export async function runDueJobs(input: {
  queue: PostgresJobQueue;
  catalog: JobCatalog;
  handlers: readonly JobHandler[];
  organizationId: string;
}): Promise<{ done: number; failures: JobFailure[] }> {
  const { queue, organizationId } = input;
  const failures: JobFailure[] = [];
  let done = 0;
  for (;;) {
    const claimed = await queue.claim({
      workerId: "test",
      limit: 100,
      leaseMs: 60_000,
      maxRunningPerOrganization: 100,
    });
    const jobs = claimed.filter((job) => job.organizationId === organizationId);
    if (jobs.length === 0) return { done, failures };
    for (const job of jobs) {
      input.catalog.validate(job.kind, job.payloadVersion, job.payload);
      const handler = input.handlers.find((item) => item.kind === job.kind);
      if (!handler) throw new Error(`No handler for ${job.kind}`);
      const context: HandlerContext = {
        organizationId,
        job,
        fence: fence(job),
        signal: new AbortController().signal,
        checkpoint: async () => {},
      };
      if (!(await handler.isCurrent(context))) {
        await queue.cancel(context.fence);
        continue;
      }
      try {
        await handler.run(context);
        await queue.succeed(context.fence);
        done++;
      } catch (error) {
        const failure = jobFailure(error);
        failures.push(failure);
        await queue.fail(context.fence, failure);
      }
    }
  }
}
