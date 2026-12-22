import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsTaxesScreen } from "@/modules/settings-taxes/settings-taxes-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function TaxesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageCurrencies");

  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider orgSlug={orgSlug}>
        <SettingsTaxesScreen />
      </ApiProvider>
    </>
  );
}
