import { getAccessSnapshot } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { loadUsers } from "@/modules/automation-rules/load";
import { RuleList } from "@/modules/automation-rules/rule-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WorkflowRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const setup = getAutomationRules();
  const [rules, usage, webhooksEnabled, users, access, t] = await Promise.all([
    ofOpenModules(ctx, setup.listWorkflows(ctx)),
    setup.usage(ctx),
    setup.webhooksEnabled(ctx),
    loadUsers(ctx),
    getAccessSnapshot(ctx),
    getUiTranslations(),
  ]);
  const records = getRecordService(ctx);
  const watching = new Set(
    rules.filter(({ trigger }) => ["field", "date"].includes(trigger.kind)).map((r) => r.module),
  );
  const fieldLabels = Object.fromEntries(
    await Promise.all(
      [...watching].map(async (module) => [
        module,
        Object.fromEntries(
          (await records.getModule(module)).fields.map(({ apiName, label }) => [apiName, label]),
        ),
      ]),
    ),
  );
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <RuleList
        orgSlug={orgSlug}
        kind="workflow"
        rules={rules}
        users={users}
        fieldLabels={fieldLabels}
        usage={usage}
        webhooks={{
          enabled: webhooksEnabled,
          canChange: access.profileKind === "administrator",
        }}
      />
    </>
  );
}
