import { getAccessSnapshot } from "@crm/core/access";
import {
  createJourneysService,
  type JourneysService,
  type JourneysWorkerDeps,
} from "@crm/core/journeys";
import { jobQueue } from "@/server/automation/queue";
import { automationRecords } from "@/server/automation/records";

/** Shared by requests and by the worker. No `outboxOptions`: no mail account can send. */
export const journeyDeps: JourneysWorkerDeps = {
  jobQueue,
  recordServiceFor: (ctx, journey) =>
    automationRecords(ctx, {
      name: "Journey",
      source: "journey",
      actor: { kind: "journey", ...journey },
    }),
  accessSnapshotProvider: (ctx, userId) =>
    getAccessSnapshot({ ...ctx, userId, accessVersion: undefined }),
};

let service: JourneysService | undefined;

export function getJourneys(): JourneysService {
  service ??= createJourneysService(journeyDeps);
  return service;
}
