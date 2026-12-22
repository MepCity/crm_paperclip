import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { GoogleExtensionsScreen } from "@/modules/ads";

export const generateMetadata = titleMetadata("shell.settings");

export default async function GoogleExtensionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageIntegrations");

  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <GoogleExtensionsScreen orgSlug={orgSlug} />
    </>
  );
}
