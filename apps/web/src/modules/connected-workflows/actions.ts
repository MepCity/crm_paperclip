"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type {
  ConnectedDefinition,
  ConnectedHead,
  ConnectedWorkflow,
} from "@crm/core/automation/connected";
import type { AutomationRun } from "@crm/core/automation/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getConnectedWorkflows } from "@/lib/automation";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

const note = (
  ctx: OrgContext,
  action: AuditAction,
  { id, name, module }: Pick<ConnectedWorkflow, "id" | "name" | "module">,
) =>
  noteSettings(ctx, {
    area: "connected_workflows",
    action,
    module,
    targetId: id,
    targetName: name,
  });

interface Input {
  head: ConnectedHead;
  definition: ConnectedDefinition;
}

/** Every change of a connected workflow: checks the permission, does it and notes it. */
async function changed(
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<ConnectedWorkflow>,
): Promise<Result<ConnectedWorkflow>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const workflow = await work(ctx);
    await note(ctx, action, workflow);
    return workflow;
  });
}

export async function createConnected(
  orgSlug: string,
  input: ConnectedHead & { module: string },
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "created", (ctx) => getConnectedWorkflows().create(ctx, input));
}

export async function saveConnectedDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "updated", (ctx) =>
    getConnectedWorkflows().saveDraft(ctx, id, revision, input),
  );
}

export async function publishConnected(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "published", (ctx) =>
    getConnectedWorkflows().publish(ctx, id, revision, input),
  );
}

export async function discardConnectedDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "updated", (ctx) =>
    getConnectedWorkflows().discardDraft(ctx, id, revision),
  );
}

export async function setConnectedActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, active ? "activated" : "deactivated", (ctx) =>
    getConnectedWorkflows().setActive(ctx, id, active),
  );
}

export async function deleteConnected(
  orgSlug: string,
  id: string,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "deleted", (ctx) => getConnectedWorkflows().remove(ctx, id));
}

export async function loadConnectedRuns(
  orgSlug: string,
  id: string,
): Promise<Result<AutomationRun[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().runs(ctx, id);
  });
}
