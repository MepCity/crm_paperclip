"use server";

import type { OrgContext } from "@crm/core";
import type {
  AssignmentRuleInput,
  AutomationRun,
  RuleKind,
  WorkflowRuleInput,
} from "@crm/core/automation";
import { isAppError, type ValidationError } from "@crm/core/errors";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getAutomationRules } from "@/lib/automation";
import { requireOrgContext } from "@/lib/session";
import type { RuleResult } from "./types";

async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<RuleResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    // By code: the rules may have been set up by another copy of the error classes.
    if (isAppError(error)) {
      if (error.code === "validation")
        return { ok: false, code: "invalid", fields: (error as ValidationError).fieldErrors };
      if (error.code === "conflict") return { ok: false, code: "conflict" };
      if (["forbidden", "permission_denied"].includes(error.code))
        return { ok: false, code: "forbidden" };
    } else console.error("Automation rule change failed", error);
    return { ok: false, code: "error" };
  }
}

type Existing = { id: string; revision: number } | undefined;

export async function saveWorkflowRule(
  orgSlug: string,
  input: WorkflowRuleInput,
  existing?: Existing,
): Promise<RuleResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return (await getAutomationRules().saveWorkflow(ctx, input, existing)).id;
  });
}

export async function saveAssignmentRule(
  orgSlug: string,
  input: AssignmentRuleInput,
  existing?: Existing,
): Promise<RuleResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return (await getAutomationRules().saveAssignment(ctx, input, existing)).id;
  });
}

export async function setRuleActive(
  orgSlug: string,
  kind: RuleKind,
  id: string,
  active: boolean,
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().setActive(ctx, kind, id, active);
  });
}

export async function deleteRule(
  orgSlug: string,
  kind: RuleKind,
  id: string,
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().remove(ctx, kind, id);
  });
}

export async function cloneRule(
  orgSlug: string,
  kind: RuleKind,
  id: string,
  copyName: string,
): Promise<RuleResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().clone(ctx, kind, id, copyName);
  });
}

export async function reorderRules(
  orgSlug: string,
  module: string,
  ids: readonly string[],
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().reorder(ctx, module, ids);
  });
}

export async function setWebhookDelivery(
  orgSlug: string,
  enabled: boolean,
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().setWebhooksEnabled(ctx, enabled);
  });
}

export async function loadRuns(
  orgSlug: string,
  ruleId: string,
): Promise<RuleResult<AutomationRun[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().runs(ctx, ruleId);
  });
}
