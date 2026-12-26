import { afterOrgTransaction, listMemberIds, type OrgContext } from "@crm/core";
import { type ActivityAutomationDeps, taskReminderMail } from "@crm/core/activity-automation";
import { automatedOrigin } from "@crm/core/automation";
import type { ActorRef, HistorySource, RecordService } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { combineWriteObservers, type WriteOrigin } from "@crm/core/records/write-observer";
import { getAutomation } from "@/lib/automation";
import { getCustomizationCoordinator } from "@/lib/customization";
import { pathFinderTracking } from "@/lib/path-finder";
import { incentives } from "@/server/incentives";
import { outsideRecordFilters } from "@/server/record-filters";
import { jobQueue } from "./queue";
import { taskNoticeSubject } from "./task-notice-messages";

/**
 * Records for automated work. It writes as the system under a name that history shows, and only
 * workflow rules and incentives hear of the write: it must not start approvals, journeys or cadences again.
 * `step` names the author in the chain that keeps rules from running in a circle. The rules' own
 * writes wait until the author's transaction ends, because they may need the rows it holds.
 */
export function automationRecords(
  ctx: OrgContext,
  author: { name: string; step: string; actor?: ActorRef; source?: HistorySource },
  cause?: WriteOrigin | null,
): RecordService {
  return createFixtureRecordService(ctx, {
    ...(author.actor ? { actor: author.actor } : { system: true }),
    actorName: author.name,
    source: author.source,
    schema: getCustomizationCoordinator(),
    listMemberIds: () => listMemberIds(ctx.orgId),
    outside: outsideRecordFilters(ctx),
    writeObserver: combineWriteObservers(
      getAutomation().observer(ctx, {
        defer: afterOrgTransaction(),
        origin: automatedOrigin(author.step, cause),
      }),
      incentives().observer(ctx),
      pathFinderTracking.observer(ctx),
    ),
  });
}

export const activityAutomation: ActivityAutomationDeps = {
  jobQueue,
  sendMail: taskReminderMail(taskNoticeSubject),
  recordServiceFor: (ctx) =>
    automationRecords(ctx, {
      name: "Recurring activity",
      step: "recurrence:series",
      source: "recurrence",
    }),
};
