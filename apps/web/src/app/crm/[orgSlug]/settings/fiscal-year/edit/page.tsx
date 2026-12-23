import { getFiscalYear, getOrganizationTimeZone } from "@crm/core";
import { zonedDay } from "@crm/core/format";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FiscalYearForm } from "@/modules/settings-company/fiscal-year-screen";
import { previewFiscalYearAction, saveFiscalYearAction } from "../actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function EditFiscalYearPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const [{ settings }, timeZone] = await Promise.all([
    getFiscalYear(org.orgId),
    getOrganizationTimeZone(org.orgId),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FiscalYearForm
        orgSlug={orgSlug}
        settings={settings}
        today={zonedDay(new Date(), timeZone)}
        onPreview={previewFiscalYearAction.bind(null, orgSlug)}
        onSave={saveFiscalYearAction.bind(null, orgSlug)}
      />
    </>
  );
}
