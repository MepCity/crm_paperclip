"use server";

import type { OrgContext } from "@crm/core";
import { NotFoundError } from "@crm/core/errors";
import type { PortalModules } from "@crm/core/portals/matrix";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { partnerPortal } from "@/server/partners";
import { getPartnerPortalAdmin, stagingPortalLink } from "@/server/portals";

export type PartnerUserAction = "reinvite" | "reset" | "disable" | "enable";

const noted = (ctx: OrgContext, targetId: string, targetName: string) =>
  noteSettings(ctx, { area: "partner_programs", action: "updated", targetId, targetName });

export async function savePortalByTier(
  orgSlug: string,
  programId: string,
  byTier: boolean,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await noted(ctx, programId, await partnerPortal().setByTier(ctx, programId, byTier));
  });
}

export async function savePortalGroup(
  orgSlug: string,
  programId: string,
  tierId: string | null,
  modules: PortalModules,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await noted(ctx, programId, await partnerPortal().saveGroup(ctx, programId, tierId, modules));
  });
}

export async function invitePartner(
  orgSlug: string,
  programId: string,
  contactId: string,
): Promise<Result<string>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    const { contacts } = await partnerPortal().view(ctx, programId);
    if (!contacts.some((one) => one.id === contactId)) throw new NotFoundError();
    return (await getPartnerPortalAdmin().invite(ctx, { contactId })).id;
  });
}

export async function partnerUserAction(
  orgSlug: string,
  id: string,
  action: PartnerUserAction,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    const admin = getPartnerPortalAdmin();
    if (action === "reinvite") await admin.reinvite(ctx, id);
    else if (action === "reset") await admin.sendReset(ctx, id);
    else if (action === "disable") await admin.disable(ctx, id);
    else if (action === "enable") await admin.enable(ctx, id);
    else throw new NotFoundError();
  });
}

/** The link in the last mail, while no mail leaves this server; null once mails are sent. */
export async function partnerLink(orgSlug: string, id: string): Promise<Result<string | null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    return (await stagingPortalLink(ctx, id, "Partner_Contacts"))?.link ?? null;
  });
}
