import { listMemberIds, type OrgContext } from "@crm/core";
import { thresholdCalendar } from "@crm/core/automation";
import { errorText, ValidationError } from "@crm/core/errors";
import { getRecordService } from "@/lib/records";

/** Whether a member may still get records of the module by the assignment thresholds. */
export async function permitThreshold(
  ctx: OrgContext,
  module: string,
  ownerId: string | undefined,
  recordId?: string,
) {
  const [members, calendar] = await Promise.all([
    listMemberIds(ctx.orgId),
    thresholdCalendar(ctx.orgId),
  ]);
  if (!ownerId || !members.includes(ownerId))
    throw new ValidationError({
      owner_id: [
        errorText(
          "thresholdMember",
          "Some of these people are no longer members of the organization.",
        ),
      ],
    });
  const service = getRecordService(ctx);
  if (!service.assignmentPermit)
    throw new Error("This record service has no assignment thresholds");
  const { allow, reason, remaining } = await service.assignmentPermit(
    module,
    ownerId,
    calendar,
    recordId,
  );
  return { permit_threshold: { allow, reason, remaining_allow_count: remaining } };
}
