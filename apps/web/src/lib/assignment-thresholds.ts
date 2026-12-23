import { listMemberIds } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { thresholdCalendar } from "@crm/core/automation";
import type { OrgContext } from "@crm/core/records";
import { ThresholdService } from "@crm/core/records/threshold-service";

export const assignmentThresholds = (ctx: OrgContext): ThresholdService =>
  new ThresholdService(ctx, {
    access: getAccessSnapshot,
    listMemberIds: () => listMemberIds(ctx.orgId),
    calendar: () => thresholdCalendar(ctx.orgId),
  });
