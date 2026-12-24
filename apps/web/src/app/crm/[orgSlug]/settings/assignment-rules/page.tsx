import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { loadUsers } from "@/modules/automation-rules/load";
import { RuleList } from "@/modules/automation-rules/rule-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function AssignmentRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [rules, users, t] = await Promise.all([
    ofOpenModules(ctx, getAutomationRules().listAssignments(ctx)),
    loadUsers(ctx),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <RuleList orgSlug={orgSlug} kind="assignment" rules={rules} users={users} />
    </>
  );
}
