import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { WebformsListScreen } from "@/modules/webforms/webforms-list-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function WebformsSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageWebforms");
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <WebformsListScreen orgSlug={orgSlug} />
      </ApiProvider>
    </>
  );
}
