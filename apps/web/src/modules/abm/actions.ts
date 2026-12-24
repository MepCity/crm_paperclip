"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { AbmInput, AbmSegment, AbmSegmentInput } from "@crm/core/records/abm";
import type { AbmService } from "@crm/core/records/abm-service";
import { abm } from "@/lib/abm";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

type Failed = Exclude<ActionState, { status: "success" }>;
export type AbmResult = Failed | { status: "success" };
export type ContactsResult = Failed | { status: "success"; ids: string[]; found: number };

/** Runs one change, which checks its own permission, and writes what it was about to the audit log. */
async function change(
  orgSlug: string,
  action: AuditAction,
  work: (service: AbmService, ctx: OrgContext) => Promise<AbmSegment | null>,
): Promise<AbmResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    const segment = await work(abm(ctx), ctx);
    await noteSettings(ctx, {
      area: "abm",
      action,
      targetId: segment?.id ?? "settings",
      targetName: segment?.name ?? "",
    });
    return { status: "success" };
  } catch (error) {
    return (await actionErrorState(error)) as Failed;
  }
}
const MANAGE = { admin: "manageAbm" } as const;

export async function saveAbmSettings(
  orgSlug: string,
  input: AbmInput,
  revision: number | null,
): Promise<AbmResult> {
  return change(orgSlug, revision === null ? "created" : "updated", async (service, ctx) => {
    await requireActionPermission(ctx, MANAGE);
    await service.save(input, revision);
    return null;
  });
}

export async function switchOffAbm(orgSlug: string): Promise<AbmResult> {
  return change(orgSlug, "deactivated", async (service, ctx) => {
    await requireActionPermission(ctx, MANAGE);
    await service.switchOff();
    return null;
  });
}

export async function recalculateAbm(orgSlug: string): Promise<AbmResult> {
  return change(orgSlug, "updated", async (service, ctx) => {
    await requireActionPermission(ctx, MANAGE);
    await service.recalculate();
    return null;
  });
}

export async function saveAbmSegment(
  orgSlug: string,
  input: AbmSegmentInput,
  existing?: { id: string; revision: number },
): Promise<AbmResult> {
  return change(orgSlug, existing ? "updated" : "created", async (service, ctx) => {
    await requireActionPermission(ctx, { feature: "abm", action: existing ? "edit" : "create" });
    return service.saveSegment(input, existing);
  });
}

export async function deleteAbmSegment(orgSlug: string, id: string): Promise<AbmResult> {
  return change(orgSlug, "deleted", async (service, ctx) => {
    await requireActionPermission(ctx, { feature: "abm", action: "delete" });
    return service.removeSegment(id);
  });
}

/** Contacts of the chosen accounts, for a campaign. */
export async function abmContacts(orgSlug: string, accountIds: string[]): Promise<ContactsResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, {
      anyOf: [{ feature: "abm", action: "view" }, MANAGE],
    });
    return {
      status: "success",
      ...(await abm(ctx).contactsOf(getRecordService(ctx), accountIds)),
    };
  } catch (error) {
    return (await actionErrorState(error)) as Failed;
  }
}
