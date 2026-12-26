import { getWorkCalendar } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { bookingInsights, listBookingSettings } from "@crm/core/calendar-booking";
import { bookingKinds } from "@crm/core/calendar-booking/model";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { permissionAllows } from "@/lib/access/route-permission";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { CalendarBookingScreen } from "@/modules/calendar-booking";
import { bookingPermission } from "@/modules/calendar-booking/booking-access";

export const generateMetadata = titleMetadata("settings.calendarBooking.title");

export default async function CalendarBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ kind?: string; period?: string; form?: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!permissionAllows(await getAccessSnapshot(ctx), bookingPermission)) notFound();
  const settings = await listBookingSettings(ctx);
  const { kind, period, form } = await searchParams;
  const tab = bookingKinds.find((key) => key === kind) ?? "appointment";
  const selectedPeriod = ["week", "month", "quarter"].find((key) => key === period) ?? "all";
  const selectForms = settings.forms.filter(({ config }) => config.kind === tab);
  const selectedForm = selectForms.find(({ id }) => id === form)?.id ?? "";
  const ids = selectForms
    .filter(({ id }) => !selectedForm || selectedForm === id)
    .map(({ id }) => id);
  const stats = await bookingInsights(ctx, ids, selectedPeriod);
  const { hours } = await getWorkCalendar(ctx.orgId);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("settings.calendarBooking.title")} />
      <CalendarBookingScreen
        orgSlug={orgSlug}
        hasBusinessHours={hours !== null}
        {...settings}
        tab={tab}
        period={selectedPeriod}
        selectedForm={selectedForm}
        stats={stats}
      />
    </>
  );
}
