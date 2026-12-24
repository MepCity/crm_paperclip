import type { OrgContext } from "@crm/core";
import { type JobHandler, PostgresJobQueue } from "@crm/core/jobs";
import { runDueJobs } from "@crm/core/testing";
import { jobCatalog } from "./queue";
import { jobHandlers } from "./runtime";

/** Work that follows from a change waits a few seconds, as signals do; see `SLOT_MS` there. */
const SOON_MS = 10_000;

/**
 * Does everything that is due as the application's worker would. Tests only. It knows every kind
 * of job, so work that a test did not think of cannot stop it, and it looks `ahead` far enough for
 * that work to be done on every run and not only when a test takes long. `replace` stands in for
 * the handlers of the same kinds.
 */
export function runAppJobs(
  ctx: Pick<OrgContext, "orgId">,
  { ahead = SOON_MS, replace = [] }: { ahead?: number; replace?: readonly JobHandler[] } = {},
) {
  const replaced = new Set(replace.map(({ kind }) => kind));
  return runDueJobs({
    queue: new PostgresJobQueue(
      jobCatalog,
      () => Date.now() + ahead,
      () => 1,
    ),
    catalog: jobCatalog,
    handlers: [...jobHandlers().filter(({ kind }) => !replaced.has(kind)), ...replace],
    organizationId: ctx.orgId,
  });
}
