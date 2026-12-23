"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { Segmentation, SegmentationInput } from "@crm/core/records/segmentation";
import type { SegmentationService } from "@crm/core/records/segmentation-service";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { segmentations } from "@/lib/segmentations";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export type SaveResult =
  | Exclude<ActionState, { status: "success" }>
  | { status: "success"; id: string };

async function change(
  ctx: OrgContext,
  action: AuditAction,
  work: (service: SegmentationService) => Promise<Segmentation>,
): Promise<SaveResult> {
  try {
    const { id, name, module } = await work(segmentations(ctx));
    await noteSettings(ctx, {
      area: "segmentation",
      action,
      module,
      targetId: id,
      targetName: name,
    });
    return { status: "success", id };
  } catch (error) {
    return (await actionErrorState(error)) as SaveResult;
  }
}
const ADMINISTRATORS =
  "the service asks for an administrator on every call; no profile key opens it";

export async function saveSegmentation(
  orgSlug: string,
  input: SegmentationInput,
  existing?: { id: string; revision: number },
): Promise<SaveResult> {
  declareActionExempt("memberOnly", ADMINISTRATORS);
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, existing ? "updated" : "created", (service) => service.save(input, existing));
}

export async function publishSegmentation(orgSlug: string, id: string): Promise<SaveResult> {
  declareActionExempt("memberOnly", ADMINISTRATORS);
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "published", (service) => service.publish(id));
}

export async function unpublishSegmentation(orgSlug: string, id: string): Promise<SaveResult> {
  declareActionExempt("memberOnly", ADMINISTRATORS);
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deactivated", (service) => service.unpublish(id));
}

export async function recountSegmentation(orgSlug: string, id: string): Promise<SaveResult> {
  declareActionExempt("memberOnly", ADMINISTRATORS);
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "updated", (service) => service.run(id));
}

export async function deleteSegmentation(orgSlug: string, id: string): Promise<SaveResult> {
  declareActionExempt("memberOnly", ADMINISTRATORS);
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deleted", (service) => service.remove(id));
}
