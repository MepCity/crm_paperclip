import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { WebformsListScreen } from "@/modules/webforms/webforms-list-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WebformsSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageWebforms");
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <WebformsListScreen
          orgSlug={orgSlug}
          initialTab={(await searchParams).tab === "ab-tests" ? "ab-tests" : undefined}
        />
      </ApiProvider>
    </>
  );
}
