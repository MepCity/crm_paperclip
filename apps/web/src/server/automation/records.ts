import { listMemberIds, type OrgContext } from "@crm/core";
import type { ActivityAutomationDeps } from "@crm/core/activity-automation";
import type { ActorRef, HistorySource, RecordService } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { getCustomizationCoordinator } from "@/lib/customization";
import { jobQueue } from "./queue";

/**
 * Records for automated work. It writes as the system under a name that history shows, without the
 * write observers: an automated write must not start approvals or automation again.
 */
export function automationRecords(
  ctx: OrgContext,
  author: { name: string; actor?: ActorRef; source?: HistorySource },
): RecordService {
  return createFixtureRecordService(ctx, {
    ...(author.actor ? { actor: author.actor } : { system: true }),
    actorName: author.name,
    source: author.source,
    schema: getCustomizationCoordinator(),
    listMemberIds: () => listMemberIds(ctx.orgId),
  });
}

export const activityAutomation: ActivityAutomationDeps = {
  jobQueue,
  recordServiceFor: (ctx) =>
    automationRecords(ctx, { name: "Recurring activity", source: "recurrence" }),
};
