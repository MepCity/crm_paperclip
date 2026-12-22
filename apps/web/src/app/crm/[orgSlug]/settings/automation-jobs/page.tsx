import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { AutomationJobsScreen } from "@/modules/cadences/automation-jobs-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function AutomationJobsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageAutomation");
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("modules.cadences.jobs.title")} />
      <AutomationJobsScreen orgSlug={orgSlug} />
    </>
  );
}
