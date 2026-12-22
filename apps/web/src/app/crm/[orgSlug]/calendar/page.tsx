import { getCalendarPreferenceRepository } from "@crm/core/definitions/runtime";
import { zonedDay } from "@crm/core/format";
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
  const location = parseCalendarLocation(await searchParams, today);
  // Without stored preferences, or while they cannot be read, the calendar shows the defaults.
  const preferences = await getCalendarPreferenceRepository()
    .then((repository) => repository.get(context.orgId, context.userId))
    .then((stored) => validCalendarPreferences(stored) ?? DEFAULT_CALENDAR_PREFERENCES)
    .catch(() => DEFAULT_CALENDAR_PREFERENCES);
  return (
    <>
      <PageTitle title={t("shell.calendar")} />
      <ApiProvider orgSlug={orgSlug}>
        <CalendarScreen
          orgSlug={orgSlug}
          userId={context.userId}
          initialLocation={location}
          initialPreferences={preferences}
        />
      </ApiProvider>
    </>
  );
}
