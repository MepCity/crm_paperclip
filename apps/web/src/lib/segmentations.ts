import { getAccessSnapshot } from "@crm/core/access";
import { organizationZone } from "@crm/core/automation";
import type { OrgContext } from "@crm/core/records";
import { SegmentationService } from "@crm/core/records/segmentation-service";

export const segmentations = (ctx: OrgContext): SegmentationService =>
  new SegmentationService(ctx, {
    access: getAccessSnapshot,
    timeZone: () => organizationZone(ctx.orgId),
  });
