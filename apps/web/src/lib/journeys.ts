import { getAccessSnapshot } from "@crm/core/access";
import {
  createJourneysService,
  type JourneysService,
  type JourneysWorkerDeps,
} from "@crm/core/journeys";
import { jobQueue } from "@/server/automation/queue";
import { automationRecords } from "@/server/automation/records";

/** Shared by requests and by the worker. Mail is loaded only by an email action. */
export const journeyDeps: JourneysWorkerDeps = {
  jobQueue,
  outboxOptionsFor: async () => (await import("@/server/mail/automation-outbox")).automationOutbox,
  recordServiceFor: (ctx, journey, cause) =>
    automationRecords(
      ctx,
      {
        name: "Journey",
        step: `journey:${journey.id}`,
        source: "journey",
        actor: { kind: "journey", ...journey },
      },
      cause,
    ),
  accessSnapshotProvider: (ctx, userId) =>
    getAccessSnapshot({ ...ctx, userId, accessVersion: undefined }),
};

let service: JourneysService | undefined;

export function getJourneys(): JourneysService {
  service ??= createJourneysService(journeyDeps);
  return service;
}
