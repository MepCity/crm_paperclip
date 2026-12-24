"use server";

import type { OrgContext } from "@crm/core";
import { loggedModule } from "@crm/core/access";
import type { AuditAction } from "@crm/core/audit-log";
import { connectedModulesOf } from "@crm/core/automation";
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

const note = async (ctx: OrgContext, action: AuditAction, workflow: ConnectedWorkflow) => {
  const module = await loggedModule(ctx, connectedModulesOf(workflow));
  await noteSettings(ctx, {
    area: "connected_workflows",
    action,
    ...(module ? { module } : {}),
    targetId: workflow.id,
    targetName: workflow.name,
  });
};

interface Input {
  head: ConnectedHead;
  definition: ConnectedDefinition;
}

/** Does a change of a connected workflow and notes it; `work` checks the permission first. */
async function changed(
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<ConnectedWorkflow>,
): Promise<Result<ConnectedWorkflow>> {
  return answered(orgSlug, async (ctx) => {
    const workflow = await work(ctx);
    await note(ctx, action, workflow);
    return workflow;
  });
}

export async function createConnected(
  orgSlug: string,
  input: ConnectedHead & { module: string },
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().create(ctx, input);
  });
}

export async function saveConnectedDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "updated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().saveDraft(ctx, id, revision, input);
  });
}

export async function publishConnected(
  orgSlug: string,
  id: string,
  revision: number,
  input: Input,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "published", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().publish(ctx, id, revision, input);
  });
}

export async function discardConnectedDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "updated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().discardDraft(ctx, id, revision);
  });
}

export async function setConnectedActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, active ? "activated" : "deactivated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().setActive(ctx, id, active);
  });
}

export async function deleteConnected(
  orgSlug: string,
  id: string,
): Promise<Result<ConnectedWorkflow>> {
  return changed(orgSlug, "deleted", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getConnectedWorkflows().remove(ctx, id);
  });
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
