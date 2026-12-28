import { errorText, ValidationError } from "../../../errors";
import { referenceId } from "../campaigns/hooks";
import type { FixtureModuleHooks } from "../hooks";

export const campaignMembersHooks: FixtureModuleHooks = {
  applyRules(fields, _input, previous, ctx) {
    const lead = referenceId(fields.Lead);
    const contact = referenceId(fields.Contact);
    if (Boolean(lead) === Boolean(contact))
      throw new ValidationError({
        Lead: [errorText("oneLeadOrContact", "Choose exactly one lead or contact.")],
      });
    // Same composite uniqueness mechanism as Contact_Roles, also on re-parenting.
    for (const row of ctx.moduleStore("Campaign_Members").records.values()) {
      if (row.id === previous?.id) continue;
      if (
        referenceId(row.fields.Campaign) === referenceId(fields.Campaign) &&
        referenceId(row.fields.Lead) === lead &&
        referenceId(row.fields.Contact) === contact
      )
        throw new ValidationError({
          [lead ? "Lead" : "Contact"]: [
            errorText("campaignMemberExists", "This member already belongs to the campaign."),
          ],
        });
    }
  },
};
