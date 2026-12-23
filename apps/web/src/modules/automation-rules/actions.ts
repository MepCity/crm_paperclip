"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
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
import { noteSettings } from "@/server/audit-log/record";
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

const AREA = { workflow: "workflow_rules", assignment: "assignment_rules" } as const;

const existingRule = (ctx: OrgContext, kind: RuleKind, id: string) =>
  kind === "workflow"
    ? getAutomationRules().getWorkflow(ctx, id)
    : getAutomationRules().getAssignment(ctx, id);

function noteRule(
  ctx: OrgContext,
  kind: RuleKind,
  action: AuditAction,
  rule: { id: string; name: string; module: string },
) {
  return noteSettings(ctx, {
    area: AREA[kind],
    action,
    module: rule.module,
    targetId: rule.id,
    targetName: rule.name,
  });
}

type Existing = { id: string; revision: number } | undefined;

export async function saveWorkflowRule(
  orgSlug: string,
  input: WorkflowRuleInput,
  existing?: Existing,
): Promise<RuleResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getAutomationRules().saveWorkflow(ctx, input, existing);
    await noteRule(ctx, "workflow", existing ? "updated" : "created", saved);
    return saved.id;
  });
}

export async function saveAssignmentRule(
  orgSlug: string,
  input: AssignmentRuleInput,
  existing?: Existing,
): Promise<RuleResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getAutomationRules().saveAssignment(ctx, input, existing);
    await noteRule(ctx, "assignment", existing ? "updated" : "created", saved);
    return saved.id;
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
    const rule = await existingRule(ctx, kind, id);
    await getAutomationRules().setActive(ctx, kind, id, active);
    await noteRule(ctx, kind, active ? "activated" : "deactivated", rule);
  });
}

export async function deleteRule(
  orgSlug: string,
  kind: RuleKind,
  id: string,
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const rule = await existingRule(ctx, kind, id);
    await getAutomationRules().remove(ctx, kind, id);
    await noteRule(ctx, kind, "deleted", rule);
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
    const copy = await getAutomationRules().clone(ctx, kind, id, copyName);
    await noteRule(ctx, kind, "cloned", await existingRule(ctx, kind, copy));
    return copy;
  });
}

export async function reorderRules(
  orgSlug: string,
  module: string,
  ids: readonly string[],
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await getAutomationRules().reorder(ctx, module, ids);
    await noteSettings(ctx, { area: "workflow_rules", action: "reordered", module });
  });
}

export async function setWebhookDelivery(
  orgSlug: string,
  enabled: boolean,
): Promise<RuleResult<void>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await getAutomationRules().setWebhooksEnabled(ctx, enabled);
    await noteSettings(ctx, {
      area: "workflow_rules",
      action: enabled ? "activated" : "deactivated",
      targetName: "Webhooks",
    });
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

export async function loadBlueprintRuns(orgSlug: string): Promise<RuleResult<AutomationRun[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return getAutomationRules().blueprintRuns(ctx);
  });
}
