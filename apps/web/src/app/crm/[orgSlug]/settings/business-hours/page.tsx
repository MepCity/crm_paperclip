import { getWorkCalendar } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { BusinessHoursScreen } from "@/modules/settings-company/business-hours-screen";
import { saveBusinessHoursAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function BusinessHoursPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const { hours } = await getWorkCalendar(org.orgId);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <BusinessHoursScreen
        orgSlug={orgSlug}
        hours={hours}
        onSave={saveBusinessHoursAction.bind(null, orgSlug)}
      />
    </>
  );
}
