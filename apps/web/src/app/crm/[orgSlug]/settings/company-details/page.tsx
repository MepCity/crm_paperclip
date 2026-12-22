import { getOrganizationTimeZone } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { CompanyDetailsScreen } from "@/modules/settings-company/company-details-screen";

import { saveOrganizationTimeZoneAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CompanyDetailsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const timeZone = await getOrganizationTimeZone(org.orgId);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CompanyDetailsScreen
        orgSlug={orgSlug}
        timeZone={timeZone}
        onSaveTimeZone={saveOrganizationTimeZoneAction.bind(null, orgSlug)}
      />
    </>
  );
}
