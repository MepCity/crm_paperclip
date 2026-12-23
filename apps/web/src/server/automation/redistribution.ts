import { listMemberIds, type OrgContext } from "@crm/core";
import {
  organizationWorkDays,
  pickOwner,
  redistribute,
  thresholdCalendar,
} from "@crm/core/automation";
import { assignmentThresholds } from "@/lib/assignment-thresholds";
import { automationRecords } from "./records";

/** One pass over the records that wait because of an assignment threshold. */
export async function redistributeRecords(ctx: OrgContext): Promise<number> {
  const thresholds = assignmentThresholds(ctx);
  // Most organizations have none; they need no further reads.
  if (!(await thresholds.waiting()).length) return 0;
  const { orgId } = ctx;
  return redistribute({
    thresholds,
    records: automationRecords(ctx, {
      name: "Assignment threshold",
      step: "assignment-threshold",
      source: "automation",
    }),
    calendar: await thresholdCalendar(orgId),
    workDays: await organizationWorkDays(orgId),
    members: await listMemberIds(orgId),
    pick: (module, ruleId, fields, definitions) =>
      pickOwner(orgId, {
        module,
        ruleId,
        fields,
        definitions,
        userId: ctx.userId,
        now: new Date(),
      }),
    now: () => new Date(),
  });
}
