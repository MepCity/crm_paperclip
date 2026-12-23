import {
  JobCatalog,
  type JobDefinition,
  JobExecutionError,
  type JobHandler,
  type JobQueue,
  jobKey,
  PostgresJobQueue,
} from "../jobs";
import type { AutomationEngine } from "./engine";

export const AUTOMATION_RUN_JOB_KIND = "automation_run";
export const AUTOMATION_DATE_JOB_KIND = "automation_date";

/**
 * `dueRef` is the due time in epoch milliseconds: a moved due time makes the old job void. The
 * execution log, unique per event and rule, makes a replay harmless.
 */
export const automationJobDefinitions: readonly JobDefinition[] = [
  {
    kind: AUTOMATION_RUN_JOB_KIND,
    version: 1,
    referenceKeys: ["runId", "moduleRef", "recordId", "dueRef"],
    retrySafe: true,
  },
  {
    kind: AUTOMATION_DATE_JOB_KIND,
    version: 1,
    referenceKeys: ["ruleId", "moduleRef", "recordId", "dueRef"],
    retrySafe: true,
  },
];

export const automationJobQueue = (): JobQueue =>
  new PostgresJobQueue(new JobCatalog(automationJobDefinitions));

interface Due {
  module: string;
  recordId: string;
  /** Epoch milliseconds. */
  due: number;
}

/** One waiting job per key; a finished one of the same key does not stand in the way. */
async function enqueue(
  queue: JobQueue,
  orgId: string,
  kind: string,
  prefix: string,
  [name, id]: readonly ["runId" | "ruleId", string],
  { module, recordId, due }: Due,
): Promise<void> {
  const parts = kind === AUTOMATION_DATE_JOB_KIND ? [prefix, id, recordId, due] : [prefix, id, due];
  for (let again = 0; ; again++) {
    const job = await queue.enqueue(
      { organizationId: orgId },
      {
        kind,
        payloadVersion: 1,
        payload: { [name]: id, moduleRef: module, recordId, dueRef: String(due) },
        idempotencyKey: jobKey(...parts, ...(again ? [`again${again}`] : [])),
        runAt: due,
      },
    );
    if (job.status === "queued" || job.status === "running") return;
  }
}

export const scheduleRun = (queue: JobQueue, orgId: string, runId: string, due: Due) =>
  enqueue(queue, orgId, AUTOMATION_RUN_JOB_KIND, "rule-run", ["runId", runId], due);

export const scheduleDate = (queue: JobQueue, orgId: string, ruleId: string, due: Due) =>
  enqueue(queue, orgId, AUTOMATION_DATE_JOB_KIND, "rule-date", ["ruleId", ruleId], due);

/** Database and record store failures are temporary; the attempt limit ends the retries. */
async function retried(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    throw new JobExecutionError({ code: "transient", retryable: true }, error);
  }
}

/** The worker's side of scheduled actions and date rules. */
export function createAutomationHandlers(engine: AutomationEngine): JobHandler[] {
  return [
    {
      kind: AUTOMATION_RUN_JOB_KIND,
      version: 1,
      isCurrent: ({ organizationId, job: { payload } }) =>
        engine.isDue(organizationId, payload.runId ?? "", Number(payload.dueRef)),
      run: ({ organizationId, job: { payload } }) =>
        retried(() => engine.runScheduled(organizationId, payload.runId ?? "")),
      onFailed: ({ organizationId, payload }) => engine.giveUp(organizationId, payload.runId ?? ""),
    },
    {
      kind: AUTOMATION_DATE_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: ({ organizationId, job: { payload } }) =>
        retried(() =>
          engine.runDate(organizationId, {
            ruleId: payload.ruleId ?? "",
            recordId: payload.recordId ?? "",
            due: Number(payload.dueRef),
          }),
        ),
    },
  ];
}
