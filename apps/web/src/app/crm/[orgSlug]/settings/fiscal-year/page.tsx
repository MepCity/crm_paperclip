import { getFiscalYear, userNameMap } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FiscalYearSummary } from "@/modules/settings-company/fiscal-year-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FiscalYearPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const [{ settings, updatedBy, updatedAt }, names] = await Promise.all([
    getFiscalYear(org.orgId),
    userNameMap(org),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FiscalYearSummary
        orgSlug={orgSlug}
        settings={settings}
        updatedBy={updatedBy && (names.get(updatedBy) ?? null)}
        updatedAt={updatedAt}
      />
    </>
  );
}
