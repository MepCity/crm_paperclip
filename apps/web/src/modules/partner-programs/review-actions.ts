"use server";

import type { RegistrationDecision, RegistrationReview } from "@crm/core/partners";
import type { RegistrationSettings } from "@crm/core/partners/registration-model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { partnerRegistrations } from "@/server/partners";

const MODULE = "Deal_Registrations";

/** Who may decide is checked by the service: a reviewer needs no right of a manager. */
export async function registrationReview(
  orgSlug: string,
  id: string,
): Promise<Result<RegistrationReview | null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module: MODULE, action: "view" });
    return partnerRegistrations().review(ctx, id);
  });
}

export async function findRegistrationAccounts(
  orgSlug: string,
  query: string,
): Promise<Result<{ id: string; name: string }[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module: MODULE, action: "view" });
    return partnerRegistrations().findAccounts(ctx, query);
  });
}

export async function decideRegistration(
  orgSlug: string,
  id: string,
  decision: RegistrationDecision,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { module: MODULE, action: "view" });
    await partnerRegistrations().decide(ctx, id, decision);
  });
}

export async function saveRegistrationSettings(
  orgSlug: string,
  settings: RegistrationSettings,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await partnerRegistrations().saveSettings(ctx, settings);
    await noteSettings(ctx, {
      area: "partner_programs",
      action: "updated",
      targetId: "registration",
      targetName: "",
    });
  });
}
