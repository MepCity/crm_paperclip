import { getAccessSnapshot } from "@crm/core/access";
import { organizationZone } from "@crm/core/automation";
import type { OrgContext } from "@crm/core/records";
import { ScoringService } from "@crm/core/records/scoring-service";

export const scoringRules = (ctx: OrgContext): ScoringService =>
  new ScoringService(ctx, {
    access: getAccessSnapshot,
    timeZone: () => organizationZone(ctx.orgId),
  });
