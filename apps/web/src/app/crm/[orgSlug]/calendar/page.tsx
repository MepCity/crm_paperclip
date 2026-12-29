import { getCompanyCalendar, getOrganizationTimeZone, shiftOf } from "@crm/core";
import { getCalendarPreferenceRepository } from "@crm/core/definitions/runtime";
import { zonedDay } from "@crm/core/format";
import { MandatoryFieldsGate } from "@/components/records/form/mandatory-fields-gate";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { parseCalendarLocation } from "@/modules/calendar/calendar-model";
import { CalendarScreen } from "@/modules/calendar/calendar-screen";
import {
  DEFAULT_CALENDAR_PREFERENCES,
  validCalendarPreferences,
} from "@/modules/calendar/preferences";

export const generateMetadata = titleMetadata("shell.calendar");

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const context = await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  const today = zonedDay(new Date(), context.timeZone ?? "UTC");
  const { hours, holidays, shifts } = await getCompanyCalendar(context.orgId);
  // Until a user chooses, the calendar follows their shift, else the organization's business hours.
  const shift = shiftOf(shifts, context.userId);
  const standard = {
    ...DEFAULT_CALENDAR_PREFERENCES,
    ...hours,
    ...(shift
      ? { workDays: shift.workDays, workStart: shift.workStart, workEnd: shift.workEnd }
      : {}),
  };
  const preferences = await getCalendarPreferenceRepository()
    .then((repository) => repository.get(context.orgId, context.userId))
    .then((stored) => validCalendarPreferences({ ...standard, ...stored }) ?? standard)
    .catch(() => standard);
  const location = parseCalendarLocation(
    await searchParams,
    today,
    preferences.defaultView,
    preferences.kinds,
  );
  return (
    <>
      <PageTitle title={t("shell.calendar")} />
      <ApiProvider orgSlug={orgSlug}>
        <MandatoryFieldsGate>
          <CalendarScreen
            orgSlug={orgSlug}
            userId={context.userId}
            initialLocation={location}
            initialPreferences={preferences}
            businessHours={hours}
            holidays={holidays}
            seriesTimeZone={await getOrganizationTimeZone(context.orgId)}
          />
        </MandatoryFieldsGate>
      </ApiProvider>
    </>
  );
}
