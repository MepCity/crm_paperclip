import { randomUUID } from "node:crypto";
import { listOrganizationIds, systemOrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import {
  createReminderHandler,
  createSeriesHandler,
  reconcileActivities,
} from "@crm/core/activity-automation";
import {
  type CadenceWorkerDeps,
  createCadenceStepHandler,
  sweepAudienceCustomViews,
  sweepDueEnrollments,
} from "@crm/core/cadences";
import { HandlerRegistry, pruneJobs, Worker } from "@crm/core/jobs";
import { createJourneyActionHandler, sweepDueJourneyActions } from "@crm/core/journeys";
import { createInMemoryMailRepository } from "@crm/core/mail/repository";
import { setOrganizationTimeZoneSource } from "@crm/core/time-zone";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { journeyDeps } from "@/lib/journeys";
import { openedMailState } from "@/server/mail/state";
import { jobCatalog, jobQueue } from "./queue";
import { activityAutomation, automationRecords } from "./records";

const POLL_MS = 2_000;
const RECONCILE_MS = 60_000;

const noMail = createInMemoryMailRepository();

/** No `outboxOptions`: no mail account can send, so an email step is recorded as not sent. */
const cadenceDeps: CadenceWorkerDeps = {
  jobQueue,
  recordServiceFor: (ctx, cadence) =>
    automationRecords(ctx, {
      name: cadence.name,
      actor: {
        kind: "cadence",
        id: cadence.id,
        versionId: cadence.versionId,
        module: cadence.module,
      },
    }),
  mailRepository: {
    ...noMail,
    read: async (orgId) => ((await openedMailState(orgId))?.repository ?? noMail).read(orgId),
  },
  accessSnapshotProvider: (ctx, userId) =>
    getAccessSnapshot({ ...ctx, userId, accessVersion: undefined }),
};

/**
 * Puts due work back on the queue that a crash or an older version left without a job, enrolls new
 * members of cadence views, and removes old finished jobs. Every part can be repeated safely.
 */
async function reconcile(orgId: string, deep: boolean): Promise<void> {
  const ctx = systemOrgContext(orgId);
  await sweepDueEnrollments(ctx, { deps: cadenceDeps });
  await sweepDueJourneyActions(ctx, { deps: journeyDeps });
  await sweepAudienceCustomViews(ctx, {
    ...cadenceDeps,
    recordService: automationRecords(ctx, { name: "Cadence" }),
  });
  if (deep) {
    await reconcileActivities(activityAutomation, orgId);
    await pruneJobs(orgId);
  }
}

interface Runtime {
  stop(): Promise<void>;
}
// One worker per process, also when a development reload runs the start code again.
const runtimeKey = Symbol.for("crm.automationRuntime");
const shared = globalThis as typeof globalThis & { [runtimeKey]?: Runtime };

/**
 * Starts the worker inside the web server. The record engine allows one writing process per
 * organization (ADR 0020), so the process that serves requests is also the one that runs due work.
 */
export function startAutomation(): Runtime {
  const running = shared[runtimeKey];
  if (running) return running;
  setOrganizationTimeZoneSource(async () => (await loadOrganizationFormat()).timeZone);
  const worker = new Worker({
    queue: jobQueue,
    catalog: jobCatalog,
    workerId: `web-${process.pid}-${randomUUID().slice(0, 8)}`,
    concurrency: 4,
    pollMs: POLL_MS,
    drainMs: 5_000,
    handlers: new HandlerRegistry([
      createCadenceStepHandler(cadenceDeps),
      createJourneyActionHandler(journeyDeps),
      createReminderHandler(activityAutomation),
      createSeriesHandler(activityAutomation),
    ]),
    onEvent: (event) => {
      if (event !== "ownership_lost") console.error(`automation: ${event}`);
    },
  });
  worker.start();

  let round = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pass = async () => {
    // Every tenth pass, and the first one, also reads the stored activities.
    const deep = round++ % 10 === 0;
    try {
      for (const orgId of await listOrganizationIds()) {
        if (stopped) return;
        await reconcile(orgId, deep).catch((error: unknown) =>
          console.error("automation: reconcile failed", error),
        );
      }
    } catch {
      console.error("automation: queue_unavailable");
    }
    if (!stopped) {
      timer = setTimeout(pass, RECONCILE_MS);
      timer.unref();
    }
  };
  void pass();

  const runtime: Runtime = {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await worker.stop();
      if (shared[runtimeKey] === runtime) shared[runtimeKey] = undefined;
    },
  };
  shared[runtimeKey] = runtime;
  return runtime;
}
