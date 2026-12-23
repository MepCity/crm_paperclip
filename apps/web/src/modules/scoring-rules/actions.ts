"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { ScoringRule, ScoringRuleInput } from "@crm/core/records/scoring";
import type { ScoringService } from "@crm/core/records/scoring-service";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { scoringRules } from "@/lib/scoring-rules";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export type SaveResult =
  | Exclude<ActionState, { status: "success" }>
  | { status: "success"; id: string };

async function change(
  ctx: OrgContext,
  action: AuditAction,
  allowed: Promise<void>,
  work: (rules: ScoringService) => Promise<ScoringRule>,
): Promise<SaveResult> {
  try {
    await allowed;
    const rule = await work(scoringRules(ctx));
    await noteSettings(ctx, {
      area: "scoring_rules",
      action,
      module: rule.module,
      targetId: rule.id,
      targetName: rule.name,
    });
    return { status: "success", id: rule.id };
  } catch (error) {
    return (await actionErrorState(error)) as SaveResult;
  }
}

export async function saveScoringRule(
  orgSlug: string,
  input: ScoringRuleInput,
  existing?: { id: string; revision: number },
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    existing ? "updated" : "created",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (rules) => rules.save(input, existing),
  );
}

export async function setScoringRuleActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    active ? "activated" : "deactivated",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (rules) => rules.setActive(id, active),
  );
}

export async function cloneScoringRule(orgSlug: string, id: string): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    "cloned",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (rules) => rules.clone(id),
  );
}

/** Starts scoring the records that were there before the rule; it goes on in the background. */
export async function runScoringRule(orgSlug: string, id: string): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    "updated",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    (rules) => rules.run(id),
  );
}

export async function deleteScoringRule(orgSlug: string, id: string): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(
    ctx,
    "deleted",
    requireActionPermission(ctx, { admin: "manageAutomation" }),
    async (rules) => {
      const rule = await rules.get(id);
      await rules.remove(id);
      return rule;
    },
  );
}
