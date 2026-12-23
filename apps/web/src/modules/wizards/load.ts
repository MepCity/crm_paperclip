import type { OrgContext } from "@crm/core";
import { isAppError } from "@crm/core/errors";
import type { WizardModule } from "@crm/core/wizards/model";
import { getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { loadUsers } from "@/modules/automation-rules/load";
import { getTemplateStore } from "@/server/mail/templates";
import { getWizards, wizardFieldsOf } from "@/server/wizards";
import type { WizardChoices } from "./types";

export async function loadWizardChoices(
  ctx: OrgContext,
  module: WizardModule,
): Promise<WizardChoices> {
  const [metadata, users, profiles, directory, templates] = await Promise.all([
    getRecordService(ctx).getModule(module),
    loadUsers(ctx),
    getWizards().profiles(ctx),
    getAutomationRules()
      .directory(ctx)
      .catch((error: unknown) => {
        // Mail to roles and groups is for those who may set up automation as well.
        if (isAppError(error)) return { roles: [], groups: [] };
        throw error;
      }),
    getTemplateStore(ctx).list(),
  ]);
  return {
    module,
    fields: metadata.fields,
    form: wizardFieldsOf(metadata),
    users,
    profiles,
    ...directory,
    emailTemplates: templates
      .filter((template) => template.module === module && template.status === "active")
      .map(({ id, name }) => ({ id, name })),
  };
}
