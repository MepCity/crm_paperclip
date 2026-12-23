"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import {
  type CpqKind,
  type CpqRule,
  type GuidedAnswer,
  type GuidedProduct,
  guidedAnswersSchema,
  guidedQuestionsSchema,
} from "@crm/core/records/cpq";
import { guidedProducts } from "@crm/core/records/cpq/guided";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { cpqRules } from "@/lib/cpq";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { CPQ_KINDS } from "./kinds";

type Failure = Extract<ActionState, { status: "error" }>;
export type CpqResult = Failure | { status: "success"; id: string };

async function change(
  ctx: OrgContext,
  kind: CpqKind,
  action: AuditAction,
  work: () => Promise<Pick<CpqRule, "id" | "name" | "module"> | null>,
): Promise<CpqResult> {
  try {
    const rule = await work();
    await noteSettings(ctx, {
      area: CPQ_KINDS[kind].area,
      action,
      ...(rule ? { module: rule.module, targetId: rule.id, targetName: rule.name } : {}),
    });
    return { status: "success", id: rule?.id ?? "" };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function saveCpqRule(
  orgSlug: string,
  kind: CpqKind,
  input: unknown,
  existing?: { id: string; revision: number },
): Promise<CpqResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, kind, existing ? "updated" : "created", async () => {
    const action = existing ? "edit" : "create";
    await requireActionPermission(ctx, CPQ_KINDS[kind].permission(action));
    return (await cpqRules(ctx, kind).save(input, existing)).rule;
  });
}

export async function setCpqRuleActive(
  orgSlug: string,
  kind: CpqKind,
  id: string,
  active: boolean,
): Promise<CpqResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, kind, active ? "activated" : "deactivated", async () => {
    await requireActionPermission(ctx, CPQ_KINDS[kind].permission("edit"));
    return cpqRules(ctx, kind).setActive(id, active);
  });
}

export async function cloneCpqRule(orgSlug: string, kind: CpqKind, id: string): Promise<CpqResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, kind, "cloned", async () => {
    await requireActionPermission(ctx, CPQ_KINDS[kind].permission("create"));
    return cpqRules(ctx, kind).clone(id);
  });
}

export async function reorderCpqRules(
  orgSlug: string,
  kind: CpqKind,
  ids: readonly string[],
): Promise<CpqResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, kind, "reordered", async () => {
    await requireActionPermission(ctx, CPQ_KINDS[kind].permission("edit"));
    await cpqRules(ctx, kind).reorder(ids);
    return null;
  });
}

export async function deleteCpqRule(
  orgSlug: string,
  kind: CpqKind,
  id: string,
): Promise<CpqResult> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, kind, "deleted", async () => {
    await requireActionPermission(ctx, CPQ_KINDS[kind].permission("delete"));
    return cpqRules(ctx, kind).remove(id);
  });
}

/** The products a flow would find, before it is saved; null when it cannot be read. */
export async function previewGuidedFlow(
  orgSlug: string,
  questions: unknown,
  answers: readonly GuidedAnswer[],
): Promise<{ products: readonly GuidedProduct[]; total: number } | null> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, CPQ_KINDS.guided.permission("edit"));
  const flow = guidedQuestionsSchema.safeParse(questions);
  const given = guidedAnswersSchema.safeParse(answers);
  if (!flow.success || !given.success) return null;
  const records = getRecordService(ctx);
  return guidedProducts(
    { questions: flow.data },
    given.data,
    records,
    async (module) => (await records.getModule(module)).fields,
  );
}
