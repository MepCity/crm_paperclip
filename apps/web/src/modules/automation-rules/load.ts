import { listMembers, type OrgContext } from "@crm/core";
import type { AutomationModule } from "@crm/core/automation";
import { isFunctionAdmin } from "@crm/core/functions";
import { getActionLibrary, getAutomationRules } from "@/lib/automation";
import { getCircuits } from "@/lib/circuits";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { getTemplateStore } from "@/server/mail/templates";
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
  const [{ fields }, tasks, users, directory, assignmentRules, templates, administered, saved] =
    await Promise.all([
      records.getModule(module),
      records.getModule("Tasks"),
      loadUsers(ctx),
      rules.directory(ctx),
      rules.activeAssignments(ctx, module),
      getTemplateStore(ctx).list(),
      // What runs with the rights of a person is for administrators to choose.
      isFunctionAdmin(ctx).then(async (admin) => {
        if (!admin) return {};
        const [functions, circuits] = await Promise.all([
          getFunctions().choices(ctx, "automation"),
          getCircuits().choices(ctx),
        ]);
        return { functions, circuits };
      }),
      getActionLibrary().choices(ctx, module),
    ]);
  return {
    module,
    fields,
    users,
    ...directory,
    assignmentRules,
    emailTemplates: templates
      .filter((template) => template.module === module && template.status === "active")
      .map(({ id, name }) => ({ id, name })),
    taskFields: tasks.fields.filter(({ apiName }) => ["Priority", "Status"].includes(apiName)),
    ...administered,
    savedActions: saved,
  };
}
