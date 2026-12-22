import { JobCatalog, PostgresJobQueue } from "../jobs";
import { runDueJobs } from "../jobs/testing";
import type { AutomationEngine } from "./engine";
import { automationJobDefinitions, createAutomationHandlers } from "./schedule";

/** What the application's worker does for the rules of one organization at `now`. Tests only. */
export async function runDueRules(engine: AutomationEngine, orgId: string, now: Date) {
  const catalog = new JobCatalog(automationJobDefinitions);
  await engine.recover(orgId);
  return runDueJobs({
    queue: new PostgresJobQueue(
      catalog,
      () => now.getTime(),
      () => 1,
    ),
    catalog,
    handlers: createAutomationHandlers(engine),
    organizationId: orgId,
  });
}
