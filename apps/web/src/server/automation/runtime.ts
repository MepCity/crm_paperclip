import { randomUUID } from "node:crypto";
import { isSandbox, listOrganizationIds, organizationSystemContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import {
  ACTIVITY_SERIES_JOB_KIND,
  createReminderHandler,
  createSeriesHandler,
  reconcileActivities,
} from "@crm/core/activity-automation";
import { appInstalled } from "@crm/core/apps";
import { AUTOMATION_RUN_JOB_KIND, createAutomationHandlers } from "@crm/core/automation";
import {
  type CadenceWorkerDeps,
  createCadenceStepHandler,
  sweepAudienceCustomViews,
  sweepDueEnrollments,
} from "@crm/core/cadences";
import { CIRCUIT_JOB_KIND, createCircuitHandlers } from "@crm/core/circuits";
import { forgetExpiredTransfers } from "@crm/core/copy-customization";
import { cleanDashboardTrash } from "@crm/core/definitions/runtime";
import { MERGE_JOB_KIND } from "@crm/core/document-merges";
import { createFunctionHandlers, FUNCTION_RUN_JOB_KIND } from "@crm/core/functions";
import { HandlerRegistry, type JobHandler, pruneJobs, Worker } from "@crm/core/jobs";
import { createJourneyActionHandler, sweepDueJourneyActions } from "@crm/core/journeys";
import { MACRO_RUN_JOB_KIND } from "@crm/core/macros";
import { createMailSendHandler } from "@crm/core/mail/outbox";
import { pruneConnections, pruneRequestKeys } from "@crm/core/mcp";
import { pathFinderJobHandler, prunePathFinder } from "@crm/core/path-finder";
import { createReportScheduleHandler } from "@crm/core/report-schedules";
import { abm } from "@/lib/abm";
import { exportFiles, getTransferService } from "@/lib/api/transfer-route";
import { getAutomation } from "@/lib/automation";
import { getCircuits } from "@/lib/circuits";
import { getFunctionSchedules, getFunctions } from "@/lib/functions";
import { journeyDeps } from "@/lib/journeys";
import { pathFinderTracking } from "@/lib/path-finder";
import { scoringRules } from "@/lib/scoring-rules";
import { segmentations } from "@/lib/segmentations";
import { getSignals } from "@/lib/signals";
import { territories } from "@/lib/territories";
import { getAbTests } from "@/lib/webforms";
import { backups } from "@/server/data-admin/backups";
import { documentMerges } from "@/server/document-merges/service";
import { forecasts } from "@/server/forecasts/service";
import { incentives } from "@/server/incentives";
import { macros } from "@/server/macros/service";
import { macroRunHandler } from "@/server/macros/worker";
import { mailProvider } from "@/server/mail/provider";
import {
  googleReceiveHandler,
  receivingWorker,
  recoverGoogleReceiving,
  shouldRunReceivingWorker,
} from "@/server/mail/receiving";
import { mailState } from "@/server/mail/state";
import { massMails } from "@/server/mass-mail/service";
import { massMailHandler } from "@/server/mass-mail/worker";
import { motivator } from "@/server/motivator";
import { isReportOpen, reportSchedules } from "@/server/reports/schedules";
import { stickyNotes } from "@/server/sticky-notes";
import { jobCatalog, jobQueue, mailReceiveQueue } from "./queue";
import { activityAutomation, automationRecords } from "./records";
import { runEach } from "./recovery";
import { redistributeRecords } from "./redistribution";

const POLL_MS = 2_000;
const RECONCILE_MS = 60_000;

/** No `outboxOptions`: no mail account can send, so an email step is recorded as not sent. */
const cadenceDeps: CadenceWorkerDeps = {
  jobQueue,
  recordServiceFor: (ctx, cadence) =>
    automationRecords(ctx, {
      name: cadence.name,
      step: `cadence:${cadence.id}`,
      actor: {
        kind: "cadence",
        id: cadence.id,
        versionId: cadence.versionId,
        module: cadence.module,
      },
    }),
  mailRepository: mailState.repository,
  signal: (orgId, source, { id, generation, recordModule, recordId }) =>
    getSignals().raise(orgId, [
      {
        source,
        key: `cadence:${id}:${generation}:${source}`,
        record: { module: recordModule, id: recordId },
      },
    ]),
  accessSnapshotProvider: (ctx, userId) =>
    getAccessSnapshot({ ...ctx, userId, accessVersion: undefined }),
};

/** Work that follows from what somebody did; all other work runs by the clock. */
const SANDBOX_JOBS: ReadonlySet<string> = new Set([
  ACTIVITY_SERIES_JOB_KIND,
  AUTOMATION_RUN_JOB_KIND,
  FUNCTION_RUN_JOB_KIND,
  CIRCUIT_JOB_KIND,
  MERGE_JOB_KIND,
  MACRO_RUN_JOB_KIND,
]);
/** In a sandbox (ADR 0043) nothing starts by itself: its jobs of that kind end without a run. */
export const quietInSandbox = (handler: JobHandler): JobHandler =>
  SANDBOX_JOBS.has(handler.kind)
    ? handler
    : {
        kind: handler.kind,
        version: handler.version,
        run: (context) => handler.run(context),
        ...(handler.onFailed ? { onFailed: handler.onFailed.bind(handler) } : {}),
        isCurrent: async (context) =>
          !(await isSandbox(context.job.organizationId)) && handler.isCurrent(context),
      };

/** What the worker does for each kind of job. */
const handlers = (): JobHandler[] => [
  createCadenceStepHandler(cadenceDeps),
  createJourneyActionHandler(journeyDeps),
  pathFinderJobHandler,
  createReminderHandler(activityAutomation),
  createSeriesHandler(activityAutomation),
  ...createAutomationHandlers(getAutomation()),
  createReportScheduleHandler({ jobQueue, isReportOpen }),
  backups.handler(),
  documentMerges.handler(),
  ...createFunctionHandlers(getFunctions(), getFunctionSchedules()),
  ...createCircuitHandlers(getCircuits().engine),
  getSignals().handler(),
  massMailHandler(),
  macroRunHandler(),
  incentives().handler(),
  stickyNotes.handler(),
  createMailSendHandler({
    ...mailState,
    ...mailProvider,
    // Records are linked by hand or where the message was written; nothing is looked up yet.
    recordAddressLookup: { findByAddress: async () => [] },
    canReadRecord: () => false,
    async onSent(message, links) {
      if (!links.length || !message.sentAt) return;
      await pathFinderTracking.captureReferences(
        await organizationSystemContext(message.organizationId),
        { id: message.id, type: "email_sent", occurredAt: message.sentAt },
        links.map(({ module, recordId }) => ({ module, id: recordId })),
      );
    },
  }),
];
export const jobHandlers = (): JobHandler[] => handlers().map(quietInSandbox);

/**
 * Puts due work back on the queue that a crash or an older version left without a job, enrolls new
 * members of cadence views, and removes old finished jobs. Every part can be repeated safely.
 */
async function reconcile(orgId: string, deep: boolean): Promise<void> {
  const ctx = await organizationSystemContext(orgId);
  if (await isSandbox(orgId)) {
    await getAutomation().recover(orgId);
    await getFunctions().recover(orgId);
    await getCircuits().engine.recover(orgId);
    await macros.recover(orgId);
    // Files of merges name people, also of a person who was erased.
    await documentMerges.clean(orgId);
    if (deep) {
      await cleanDashboardTrash(ctx);
      await pruneJobs(orgId);
      await prunePathFinder(orgId);
      await pruneRequestKeys(orgId);
      await pruneConnections(orgId);
    }
    return;
  }
  await sweepDueEnrollments(ctx, { deps: cadenceDeps });
  await sweepDueJourneyActions(ctx, { deps: journeyDeps });
  await sweepAudienceCustomViews(ctx, {
    ...cadenceDeps,
    recordService: automationRecords(ctx, { name: "Cadence", step: "cadence:audience" }),
  });
  await getAutomation().recover(orgId);
  await reportSchedules.recover(orgId);
  await getFunctions().recover(orgId);
  await getFunctionSchedules().recover(orgId);
  await getCircuits().engine.recover(orgId);
  // Not awaited: many records take a while, and the other organizations wait for this pass.
  void scoringRules(ctx)
    .resume()
    .catch((error: unknown) => console.error("automation: scoring stopped", error));
  void segmentations(ctx)
    .resume()
    .catch((error: unknown) => console.error("automation: segmentation stopped", error));
  void appInstalled(orgId, "abm")
    .then((installed) => (installed ? abm(ctx).resume() : undefined))
    .catch((error: unknown) => console.error("automation: account-based marketing stopped", error));
  void territories(ctx)
    .resume()
    .catch((error: unknown) => console.error("automation: territory rules stopped", error));
  await runEach({
    // A forecast keeps the numbers of the moment its period ended.
    "forecast freeze": () => forecasts().freezeDue(ctx),
    "motivator results": () => motivator().freezeDue(ctx),
    redistribution: () => redistributeRecords(ctx),
    "data backup": () => backups.runDue(orgId),
    "backup cleanup": () => backups.clean(orgId),
    "merge cleanup": () => documentMerges.clean(orgId),
    "transfer cleanup": () => getTransferService().clean(ctx),
    // What a restart left without a job.
    signals: () => getSignals().deliver(orgId),
    "mail receiving": () => recoverGoogleReceiving(orgId),
    "mass e-mails": () => massMails.recover(orgId),
    macros: () => macros.recover(orgId),
    incentives: () => incentives().follow(orgId),
    "web form tests": () => getAbTests().recover(orgId),
    ...(deep
      ? {
          "deleted dashboards": () => cleanDashboardTrash(ctx),
          "path tracking": () => prunePathFinder(orgId),
          "request keys": () => pruneRequestKeys(orgId),
          "ended AI connections": () => pruneConnections(orgId),
        }
      : {}),
  });
  if (deep) {
    await reconcileActivities(activityAutomation, orgId);
    await pruneJobs(orgId);
    await getSignals().clean(orgId);
  }
}

interface Runtime {
  stop(): Promise<void>;
}
// One worker per process, also when a development reload runs the start code again.
const runtimeKey = Symbol.for("crm.automationRuntime");
const shared = globalThis as typeof globalThis & { [runtimeKey]?: Runtime };

/**
 * Starts the worker inside the web server, which already holds the records in memory; a process
 * of its own would hold them once more (ADR 0020).
 */
export function startAutomation(): Runtime {
  const running = shared[runtimeKey];
  if (running) return running;
  const worker = new Worker({
    queue: jobQueue,
    catalog: jobCatalog,
    workerId: `web-${process.pid}-${randomUUID().slice(0, 8)}`,
    concurrency: 4,
    pollMs: POLL_MS,
    drainMs: 5_000,
    handlers: new HandlerRegistry(jobHandlers()),
    onEvent: (event, detail) => {
      if (event !== "ownership_lost")
        console.error(`automation: ${event}${detail ? ` ${detail}` : ""}`);
    },
  });
  worker.start();
  let receiving: Worker | undefined;
  let receivingStopping: Promise<unknown> | undefined;
  const onReceiveEvent = (event: string) => {
    if (event !== "ownership_lost") console.error(`mail receiving: ${event}`);
  };
  const wakeReceiving = () => {
    if (stopped || receiving) return;
    if (receivingStopping) {
      void receivingStopping.then(wakeReceiving);
      return;
    }
    const handler = googleReceiveHandler();
    if (!handler) return;
    receiving = new Worker({
      queue: mailReceiveQueue,
      catalog: jobCatalog,
      workerId: `receive-${process.pid}-${randomUUID().slice(0, 8)}`,
      concurrency: 4,
      pollMs: POLL_MS,
      drainMs: 5_000,
      handlers: new HandlerRegistry([quietInSandbox(handler)]),
      onEvent: onReceiveEvent,
    });
    receiving.start();
  };
  const idleReceiving = async () => {
    const current = receiving;
    receiving = undefined;
    if (!current) return receivingStopping;
    receivingStopping = current.stop();
    try {
      await receivingStopping;
    } finally {
      receivingStopping = undefined;
    }
  };
  receivingWorker.wake = wakeReceiving;

  let round = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pass = async () => {
    // Every tenth pass, and the first one, also reads the stored activities.
    const deep = round++ % 10 === 0;
    if (deep)
      await exportFiles
        .sweep()
        .catch((error: unknown) => console.error("automation: export files not swept", error));
    await forgetExpiredTransfers().catch((error: unknown) =>
      console.error("automation: expired copies stayed", error),
    );
    try {
      if (await shouldRunReceivingWorker()) wakeReceiving();
      else if (receiving) {
        await idleReceiving();
        if (await shouldRunReceivingWorker()) wakeReceiving();
      }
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
      getFunctions().stopRunning();
      receivingWorker.wake = () => {};
      await Promise.all([worker.stop(), idleReceiving()]);
      if (shared[runtimeKey] === runtime) shared[runtimeKey] = undefined;
    },
  };
  shared[runtimeKey] = runtime;
  // The server exits by itself. The queue recovers work whose lease expires.
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => void runtime.stop().catch(() => {}));
  return runtime;
}
