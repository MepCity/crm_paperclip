import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { AutomationJobsScreen } from "@/modules/cadences/automation-jobs-screen";

export const generateMetadata = titleMetadata("shell.settings");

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
