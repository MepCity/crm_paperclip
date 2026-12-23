"use server";

import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { AuditAction } from "@crm/core/audit-log";
import {
  type PipelineInput,
  PipelineService,
  type StagesInput,
  type TransferInput,
  type TransferResult,
} from "@crm/core/records/pipeline-service";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { assertUnlockedForRules } from "@/lib/approvals";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

const ACCESS = { admin: "moduleCustomization" } as const;

async function change(
  orgSlug: string,
  action: AuditAction,
  allow: (ctx: OrgContext) => Promise<unknown>,
  work: (service: PipelineService) => Promise<string>,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await allow(ctx);
    const service = new PipelineService(ctx, getAccessSnapshot, {
      assertEditable: (ids) => assertUnlockedForRules(ctx, "Deals", ids),
    });
    const targetName = await work(service);
    await noteSettings(ctx, { area: "pipelines", action, targetName });
  } catch (error) {
    return actionErrorState(error);
  }
  // Stages and pipelines appear on every page with deals.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}

export async function saveStagesAction(
  orgSlug: string,
  revision: string,
  stages: StagesInput,
): Promise<ActionState> {
  return change(
    orgSlug,
    "updated",
    (ctx) => requireActionPermission(ctx, ACCESS),
    async (service) => {
      await service.saveStages(revision, stages);
      return "Stage-Probability Mapping";
    },
  );
}

export async function savePipelineAction(
  orgSlug: string,
  revision: string,
  pipeline: PipelineInput,
): Promise<ActionState> {
  return change(
    orgSlug,
    pipeline.id ? "updated" : "created",
    (ctx) => requireActionPermission(ctx, ACCESS),
    async (service) => {
      await service.savePipeline(revision, pipeline);
      return pipeline.name;
    },
  );
}

export async function reorderPipelinesAction(
  orgSlug: string,
  revision: string,
  ids: string[],
): Promise<ActionState> {
  return change(
    orgSlug,
    "updated",
    (ctx) => requireActionPermission(ctx, ACCESS),
    async (service) => {
      const { pipelines } = await service.reorder(revision, ids);
      return pipelines.map(({ name }) => name).join(", ");
    },
  );
}

export async function deletePipelineAction(
  orgSlug: string,
  revision: string,
  id: string,
  transfer?: TransferInput,
): Promise<{ state: ActionState; result?: TransferResult }> {
  let result: TransferResult | undefined;
  const state = await change(
    orgSlug,
    "deleted",
    (ctx) => requireActionPermission(ctx, ACCESS),
    async (service) => {
      const { settings: _, name, ...counts } = await service.remove(revision, id, transfer);
      result = counts;
      return name;
    },
  );
  return { state, ...(result ? { result } : {}) };
}
