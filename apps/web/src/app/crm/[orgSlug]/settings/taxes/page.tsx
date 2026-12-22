import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { SettingsTaxesScreen } from "@/modules/settings-taxes/settings-taxes-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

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
