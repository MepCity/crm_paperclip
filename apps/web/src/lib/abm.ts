import { getAccessSnapshot } from "@crm/core/access";
import { organizationZone } from "@crm/core/automation";
import { mailTouches } from "@crm/core/mail/touches";
import type { OrgContext } from "@crm/core/records";
import { AbmService } from "@crm/core/records/abm-service";

/** Account-based marketing of one organization (ADR 0050). */
export const abm = (ctx: OrgContext): AbmService =>
  new AbmService(ctx, {
    access: getAccessSnapshot,
    timeZone: () => organizationZone(ctx.orgId),
    mails: (since) => mailTouches(ctx.orgId, since),
  });
