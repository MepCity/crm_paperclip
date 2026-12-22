import { listMembers, type OrgContext } from "@crm/core";
import type { AutomationModule } from "@crm/core/automation";
import { getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import type { EditorChoices, Named } from "./types";

export async function loadUsers(ctx: OrgContext): Promise<Named[]> {
  return (await listMembers(ctx))
    .map(({ userId, name, email }) => ({ id: userId, name: name || email }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
}

export async function loadChoices(
  ctx: OrgContext,
  module: AutomationModule,
): Promise<EditorChoices> {
  const records = getRecordService(ctx);
  const rules = getAutomationRules();
  const [{ fields }, tasks, users, directory, assignmentRules] = await Promise.all([
    records.getModule(module),
    records.getModule("Tasks"),
    loadUsers(ctx),
    rules.directory(ctx),
    rules.activeAssignments(ctx, module),
  ]);
  return {
    module,
    fields,
    users,
    ...directory,
    assignmentRules,
    taskFields: tasks.fields.filter(({ apiName }) => ["Priority", "Status"].includes(apiName)),
  };
}
