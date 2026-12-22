import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsCurrenciesScreen } from "@/modules/settings-currencies/settings-currencies-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CurrenciesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageCurrencies");

  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsCurrenciesScreen />
    </>
  );
}
