"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { ThresholdService, ThresholdStats } from "@crm/core/records/threshold-service";
import type { AssignmentThreshold, ThresholdInput } from "@crm/core/records/thresholds";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { assignmentThresholds } from "@/lib/assignment-thresholds";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

type Failure = Extract<ActionState, { status: "error" }>;
export type SaveResult = Failure | { status: "success"; id: string };

async function change(
  ctx: OrgContext,
  action: AuditAction,
  allowed: Promise<void>,
  work: (thresholds: ThresholdService) => Promise<AssignmentThreshold>,
): Promise<SaveResult> {
  try {
    await allowed;
    const { id, module } = await work(assignmentThresholds(ctx));
    await noteSettings(ctx, { area: "assignment_thresholds", action, module, targetId: id });
    return { status: "success", id };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function saveThreshold(
  orgSlug: string,
  input: ThresholdInput,
  existing?: { id: string; revision: number },
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    existing ? "updated" : "created",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (thresholds) => thresholds.save(input, existing),
  );
}

export async function setThresholdActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    active ? "activated" : "deactivated",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (thresholds) => thresholds.setActive(id, active),
  );
}

export async function deleteThreshold(orgSlug: string, id: string): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    "deleted",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    async (thresholds) => {
      const threshold = await thresholds.get(id);
      await thresholds.remove(id);
      return threshold;
    },
  );
}

export async function loadThresholdStats(
  orgSlug: string,
  id: string,
): Promise<Failure | { status: "success"; stats: ThresholdStats }> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return { status: "success", stats: await assignmentThresholds(ctx).stats(id) };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}
