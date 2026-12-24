import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { ForbiddenError } from "@crm/core/errors";
import { mailRecordFilters } from "@crm/core/mail/record-filters";
import type { OutsideRecordFilters } from "@crm/core/records/outside-filters";
import { getCadences } from "@/lib/cadences";

/** What lists ask PostgreSQL about their records, for the person who looks at the list. */
export const outsideRecordFilters = (ctx: OrgContext): OutsideRecordFilters => ({
  ...mailRecordFilters(ctx),
  async cadences(module, standing, cadenceIds) {
    const { permissions } = await getAccessSnapshot(ctx);
    if (!permissions.features.cadences.view)
      throw new ForbiddenError(undefined, "permission_denied");
    return getCadences().recordsIn(ctx, module, standing, cadenceIds);
  },
});
