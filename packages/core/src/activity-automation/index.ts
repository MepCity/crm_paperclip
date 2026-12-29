import type { RecordData } from "../records";
import { APPOINTMENTS } from "../records/booking";
import type { RecordWriteObserver } from "../records/write-observer";
import { organizationSystemContext } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { type ActivityAutomationDeps, scheduleReminders } from "./reminders";
import {
  changesSeries,
  followNewSeries,
  followSeries,
  isSeriesModule,
  knownOccurrences,
  seriesCompanion,
  startMissedSeries,
} from "./series";
import { repeatRule, repeatSeries } from "./values";

export { outboxReminderMail, taskReminderMail } from "./mail";
export { type ActivityAutomationDeps, createReminderHandler, deliverReminder } from "./reminders";
export {
  applyToUpcoming,
  createSeriesHandler,
  deleteFromHere,
  seriesInfo,
  topUpSeries,
  UPCOMING_OCCURRENCES,
} from "./series";
export type { TaskNoticeSubject } from "./task-notices";
export * from "./types";

const ALL_VIEWS = {
  Tasks: "all-tasks",
  Events: "all-meetings",
  Calls: "all-calls",
  [APPOINTMENTS]: "all-appointments",
} as const;

/** Follows every saved task, meeting, call and appointment: its reminders and its repeat rule. */
export function activityWriteObserver(
  ctx: OrgContext,
  deps: ActivityAutomationDeps,
): RecordWriteObserver {
  return {
    assertEditable: async () => {},
    reaches: changesSeries,
    companion: (events, rights) => seriesCompanion(deps, ctx.orgId, events, rights),
    async afterWrite({ module, record }) {
      if (!Object.hasOwn(ALL_VIEWS, module)) return;
      await scheduleReminders(deps, ctx.orgId, module, record, deps.now?.() ?? new Date());
      if (isSeriesModule(module)) await followSeries(deps, ctx.orgId, module, record.id);
    },
  };
}

const HOUR_MS = 3_600_000;

/**
 * Finds what no observer saw: imported or restored activities, demo data, a failed observer.
 * Reminders missed in the last day are still delivered once; older ones are not.
 */
export async function reconcileActivities(
  deps: ActivityAutomationDeps,
  orgId: string,
): Promise<void> {
  const records = deps.recordServiceFor(await organizationSystemContext(orgId));
  const now = deps.now?.() ?? new Date();
  for (const [module, viewId] of Object.entries(ALL_VIEWS)) {
    for (let page = 1; ; page++) {
      const listed = await records.list(module, { viewId, page, perPage: 100 });
      const repeating: RecordData[] = [];
      for (const record of listed.records) {
        const saved = Date.parse(String(record.fields.Modified_Time ?? ""));
        const after = new Date(Math.max(saved || 0, now.getTime() - 24 * HOUR_MS));
        await scheduleReminders(deps, orgId, module, record, after, new Date(+now + 2 * HOUR_MS));
        const value = record.fields.Recurring_Activity;
        // An occurrence names its series, so one that is not stored yet never starts its own.
        if (repeatRule(value) && !repeatSeries(value)) repeating.push(record);
      }
      if (isSeriesModule(module) && repeating.length) {
        const known = await knownOccurrences(
          orgId,
          module,
          repeating.map((record) => record.id),
        );
        for (const record of repeating)
          if (!known.has(record.id)) await startMissedSeries(deps, orgId, module, record.id);
      }
      if (!listed.moreRecords) break;
    }
  }
  await followNewSeries(deps, orgId);
}
