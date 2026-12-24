import { getAccessSnapshot } from "@crm/core/access";
import { isFunctionAdmin } from "@crm/core/functions";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getActionLibrary, getAutomationRules } from "@/lib/automation";
import { getCircuits } from "@/lib/circuits";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { ActionLibraryPage } from "@/modules/automation-actions/action-library";
import { isActionTab } from "@/modules/automation-actions/tabs";
import { loadUsers } from "@/modules/automation-rules/load";
import { getTemplateStore } from "@/server/mail/templates";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ActionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; tab?: string[] }>;
}) {
  const { orgSlug, tab: [tab = "alerts", ...rest] = [] } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  if (!isActionTab(tab) || rest.length) notFound();
  const library = getActionLibrary();
  const [
    actions,
    inline,
    failures,
    users,
    templates,
    functions,
    circuits,
    assignmentRules,
    webhooks,
    t,
  ] = await Promise.all([
    ofOpenModules(ctx, library.list(ctx)),
    tab === "rules" ? ofOpenModules(ctx, library.inline(ctx)) : [],
    tab === "failures" || tab === "webhooks" ? library.failures(ctx) : [],
    loadUsers(ctx),
    getTemplateStore(ctx).list(),
    isFunctionAdmin(ctx).then((admin) => (admin ? getFunctions().choices(ctx, "automation") : [])),
    getCircuits().choices(ctx),
    ofOpenModules(ctx, getAutomationRules().listAssignments(ctx)),
    // Sending data to other systems is for administrators to switch.
    tab === "webhooks"
      ? getAccessSnapshot(ctx).then(async ({ profileKind }) =>
          profileKind === "administrator"
            ? { enabled: await getAutomationRules().webhooksEnabled(ctx) }
            : undefined,
        )
      : undefined,
    getUiTranslations(),
  ]);
  const records = getRecordService(ctx);
  const changed = [...actions, ...inline].filter(({ action }) => action.kind === "field_update");
  const fields = Object.fromEntries(
    await Promise.all(
      [...new Set(changed.map(({ module }) => module))].map(async (module) => [
        module,
        Object.fromEntries(
          (await records.getModule(module)).fields.map(({ apiName, label }) => [apiName, label]),
        ),
      ]),
    ),
  );
  const named = (list: readonly { id: string; name: string }[]) =>
    list.map(({ id, name }) => ({ id, name }));
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ActionLibraryPage
        key={tab}
        orgSlug={orgSlug}
        tab={tab}
        actions={actions}
        inline={inline}
        failures={failures}
        {...(webhooks ? { webhooks } : {})}
        names={{
          users,
          templates: named(templates),
          functions: named(functions),
          circuits: named(circuits),
          assignmentRules: named(assignmentRules),
          fields,
        }}
      />
    </>
  );
}
