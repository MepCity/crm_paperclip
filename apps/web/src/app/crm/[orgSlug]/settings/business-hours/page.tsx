import { getCompanyCalendar, listMembers } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { BusinessHoursScreen } from "@/modules/settings-company/business-hours-screen";
import { deleteShiftAction, saveBusinessHoursAction, saveShiftAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function BusinessHoursPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const [{ hours, shifts }, members] = await Promise.all([
    getCompanyCalendar(org.orgId),
    listMembers(org),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <BusinessHoursScreen
        orgSlug={orgSlug}
        hours={hours}
        shifts={shifts}
        people={members.map((member) => ({ id: member.userId, name: member.name || member.email }))}
        actions={{
          save: saveBusinessHoursAction.bind(null, orgSlug),
          saveShift: saveShiftAction.bind(null, orgSlug),
          removeShift: deleteShiftAction.bind(null, orgSlug),
        }}
      />
    </>
  );
}
