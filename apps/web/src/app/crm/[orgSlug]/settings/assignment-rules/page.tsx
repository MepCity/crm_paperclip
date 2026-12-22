import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { RuleList } from "@/modules/automation-rules/rule-list";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function AssignmentRulesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [rules, users, t] = await Promise.all([
    getAutomationRules().listAssignments(ctx),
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
