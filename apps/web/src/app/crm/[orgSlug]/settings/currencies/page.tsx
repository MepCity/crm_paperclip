import { readCurrencies } from "@crm/core/records/currency-service";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsCurrenciesScreen } from "@/modules/settings-currencies/settings-currencies-screen";
import { addCurrencyAction, confirmHomeCurrencyAction, updateCurrencyAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CurrenciesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageCurrencies");

  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsCurrenciesScreen
        orgSlug={orgSlug}
        settings={await readCurrencies(ctx)}
        actions={{
          confirmHome: confirmHomeCurrencyAction.bind(null, orgSlug),
          add: addCurrencyAction.bind(null, orgSlug),
          update: updateCurrencyAction.bind(null, orgSlug),
        }}
      />
    </>
  );
}
