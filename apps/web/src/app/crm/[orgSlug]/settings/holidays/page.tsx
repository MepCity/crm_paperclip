import { getWorkCalendar } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HolidaysScreen } from "@/modules/settings-company/holidays-screen";
import { deleteHolidayAction, saveHolidayAction } from "../business-hours/actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function HolidaysPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const { holidays } = await getWorkCalendar(org.orgId);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HolidaysScreen
        orgSlug={orgSlug}
        holidays={holidays}
        actions={{
          save: saveHolidayAction.bind(null, orgSlug),
          remove: deleteHolidayAction.bind(null, orgSlug),
        }}
      />
    </>
  );
}
