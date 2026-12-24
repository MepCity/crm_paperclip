import { getOrganizationCompanyDetails, getOrganizationTimeZone } from "@crm/core";
import { getOrganizationLogoVersion } from "@crm/core/tenancy/logo";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { CompanyDetailsScreen } from "@/modules/settings-company/company-details-screen";

import { appUrl } from "@/server/portals";
import { saveCompanyDetailsAction, saveOrganizationTimeZoneAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CompanyDetailsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const [timeZone, company, logo] = await Promise.all([
    getOrganizationTimeZone(org.orgId),
    getOrganizationCompanyDetails(org),
    getOrganizationLogoVersion(org),
  ]);
  // A6-10: the organization's own details, not demonstration data.
  const details = {
    name: company.name,
    displayId: company.id,
    email: company.email,
    phone: company.phone,
    mobile: company.mobile,
    fax: company.fax,
    website: company.website,
    address: company.address,
    accessUrl: new URL(`/crm/${company.slug}/`, appUrl()).toString(),
  };
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CompanyDetailsScreen
        orgSlug={orgSlug}
        timeZone={timeZone}
        onSaveTimeZone={saveOrganizationTimeZoneAction.bind(null, orgSlug)}
        details={details}
        logo={logo}
        onSaveDetails={saveCompanyDetailsAction.bind(null, orgSlug)}
      />
    </>
  );
}
