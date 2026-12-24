"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { MembershipStatus } from "@crm/core/partners";
import type { Program, ProgramInput } from "@crm/core/partners/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { partnerPrograms } from "@/server/partners";

const changed = (
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<{ id: string; name: string }>,
): Promise<Result<string>> =>
  answered(orgSlug, async (ctx) => {
    const target = await work(ctx);
    await noteSettings(ctx, {
      area: "partner_programs",
      action,
      targetId: target.id,
      targetName: target.name,
    });
    return target.id;
  });

export async function saveProgram(
  orgSlug: string,
  id: string | null,
  input: ProgramInput,
): Promise<Result<string>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    return { id: await partnerPrograms().save(ctx, id, input), name: input.name };
  });
}

export async function setProgramStatus(
  orgSlug: string,
  id: string,
  status: Program["status"],
): Promise<Result<string>> {
  return changed(orgSlug, status === "active" ? "activated" : "deactivated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    return { id, name: await partnerPrograms().setStatus(ctx, id, status) };
  });
}

export async function deleteProgram(orgSlug: string, id: string): Promise<Result<string>> {
  return changed(orgSlug, "deleted", async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    return { id, name: await partnerPrograms().remove(ctx, id) };
  });
}

export async function findFreeCompanies(
  orgSlug: string,
  query: string,
): Promise<Result<{ id: string; name: string }[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    return partnerPrograms().freeCompanies(ctx, query);
  });
}

/** Changes of a partner are kept in the history of the program, so they need no other entry. */
export async function addPartners(
  orgSlug: string,
  id: string,
  tierId: string,
  companyIds: string[],
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await partnerPrograms().addPartners(ctx, id, tierId, companyIds);
  });
}

export async function removePartner(
  orgSlug: string,
  id: string,
  companyId: string,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await partnerPrograms().removePartner(ctx, id, companyId);
  });
}

export async function setPartnerStatus(
  orgSlug: string,
  id: string,
  companyId: string,
  status: MembershipStatus,
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await partnerPrograms().setPartnerStatus(ctx, id, companyId, status);
  });
}

export async function decideTier(
  orgSlug: string,
  id: string,
  companyId: string,
  decision: { from: string; to: string; note: string },
): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "managePartners" });
    await partnerPrograms().decide(ctx, id, companyId, decision);
  });
}
