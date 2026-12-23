import { AccessDenied } from "@/components/shell/access-denied";
import { renderForecastForm } from "@/lib/forecasts/form-page";
import { readForecasts } from "@/lib/forecasts/read";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { forecasts } from "@/server/forecasts/service";

export const generateMetadata = titleMetadata("forecasts.edit");

export default async function EditForecastPage({
  params,
}: {
  params: Promise<{ orgSlug: string; forecastId: string }>;
}) {
  const { orgSlug, forecastId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const found = await readForecasts(() => forecasts().get(ctx, forecastId));
  return found ? renderForecastForm(ctx, found, "edit", found.forecast) : <AccessDenied />;
}
