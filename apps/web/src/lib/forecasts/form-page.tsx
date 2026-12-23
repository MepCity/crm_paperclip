import { listMembers, type OrgContext } from "@crm/core";
import type { Forecast, ForecastOverview } from "@crm/core/forecasts";
import { redirect } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { getRecordService } from "@/lib/records";
import { ForecastForm } from "@/modules/forecasts/forecast-form";
import { forecastActions } from "./bound-actions";

/** The form for a new forecast, a copy of another one, or a change of one. */
export async function renderForecastForm(
  ctx: OrgContext,
  overview: ForecastOverview,
  mode: "create" | "clone" | "edit",
  source?: Forecast,
) {
  if (!overview.manages) return <AccessDenied />;
  // Nothing is set up yet: the Forecasts page offers the configuration.
  if (!overview.settings) redirect(`/crm/${ctx.orgSlug}/tab/Forecasts`);
  const [{ fields }, members, t] = await Promise.all([
    getRecordService(ctx).getModule("Deals"),
    listMembers(ctx),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t(mode === "edit" ? "forecasts.edit" : "forecasts.create")} />
      <ForecastForm
        orgSlug={ctx.orgSlug}
        settings={overview.settings}
        hierarchy={overview.hierarchy}
        currency={overview.currency}
        today={overview.today}
        fields={fields}
        users={members.map((member) => ({ id: member.userId, name: member.name }))}
        mode={mode}
        source={source}
        actions={forecastActions(ctx.orgSlug)}
      />
    </>
  );
}
