import type { OrgContext } from "@crm/core";
import { type JobHandler, PostgresJobQueue } from "@crm/core/jobs";
import { runDueJobs } from "@crm/core/testing";
import { jobCatalog } from "./queue";
import { jobHandlers } from "./runtime";

/** Work that follows from a change waits a few seconds, as signals do; see `SLOT_MS` there. */
const SOON_MS = 10_000;

/**
 * Runs the main application worker's due jobs on the test clock. The receiving worker has its
 * own queue lane. `ahead` includes work scheduled a few seconds out, and `replace` overrides
 * handlers of the same kinds.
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
      false,
    ),
    catalog: jobCatalog,
    handlers: [...jobHandlers().filter(({ kind }) => !replaced.has(kind)), ...replace],
    organizationId: ctx.orgId,
  });
}
