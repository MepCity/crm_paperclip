"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { ActionPlace, SavedActionInput, StoredAction } from "@crm/core/automation";
import { isAutomationModule } from "@crm/core/automation/model";
import { NotFoundError } from "@crm/core/errors";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getActionLibrary } from "@/lib/automation";
import { loadChoices } from "@/modules/automation-rules/load";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

const note = (
  ctx: OrgContext,
  action: AuditAction,
  { id, name, module }: Pick<StoredAction, "id" | "name" | "module">,
) => noteSettings(ctx, { area: "actions", action, module, targetId: id, targetName: name });

/** What the form of an action offers for a module. */
export async function loadActionChoices(
  orgSlug: string,
  module: string,
): Promise<Result<EditorChoices>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    if (!isAutomationModule(module)) throw new NotFoundError();
    return loadChoices(ctx, module);
  });
}

export async function saveAction(
  orgSlug: string,
  input: SavedActionInput,
  existing?: { id: string; revision: number },
): Promise<Result<string>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getActionLibrary().save(ctx, input, existing);
    await note(ctx, existing ? "updated" : "created", saved);
    return saved.id;
  });
}

export async function deleteAction(orgSlug: string, id: string): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await note(ctx, "deleted", await getActionLibrary().remove(ctx, id));
  });
}

/** Writes the action into every rule that names it, then deletes it. */
export async function releaseAction(orgSlug: string, id: string): Promise<Result<void>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { action, rules } = await getActionLibrary().release(ctx, id);
    await note(ctx, "deleted", action);
    for (const { id: targetId, name } of rules)
      await noteSettings(ctx, {
        area: "workflow_rules",
        action: "updated",
        module: action.module,
        targetId,
        targetName: name,
      });
  });
}

/** Takes an action out of a rule, which names it from then on. */
export async function extractAction(
  orgSlug: string,
  from: { rule: string; revision: number; place: ActionPlace },
  head: { name: string; description: string },
): Promise<Result<string>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { action, rule } = await getActionLibrary().extract(ctx, from, head);
    await note(ctx, "created", action);
    await noteSettings(ctx, {
      area: "workflow_rules",
      action: "updated",
      module: action.module,
      targetId: rule.id,
      targetName: rule.name,
    });
    return action.id;
  });
}
