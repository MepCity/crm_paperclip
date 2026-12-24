import { getCompanyCalendar } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HolidaysScreen } from "@/modules/settings-company/holidays-screen";
import {
  deleteHolidayAction,
  deleteHolidayListAction,
  saveHolidayAction,
  saveHolidayListAction,
} from "../business-hours/actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function HolidaysPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const { holidays, holidayLists } = await getCompanyCalendar(org.orgId);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HolidaysScreen
        orgSlug={orgSlug}
        holidays={holidays}
        lists={holidayLists}
        actions={{
          save: saveHolidayAction.bind(null, orgSlug),
          remove: deleteHolidayAction.bind(null, orgSlug),
          saveList: saveHolidayListAction.bind(null, orgSlug),
          removeList: deleteHolidayListAction.bind(null, orgSlug),
        }}
      />
    </>
  );
}
