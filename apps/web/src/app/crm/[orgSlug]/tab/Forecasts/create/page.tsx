import { AccessDenied } from "@/components/shell/access-denied";
import { renderForecastForm } from "@/lib/forecasts/form-page";
import { readForecasts } from "@/lib/forecasts/read";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { forecasts } from "@/server/forecasts/service";

export const generateMetadata = titleMetadata("forecasts.create");

/** A new forecast; `clone` names the one it copies. */
export default async function CreateForecastPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ clone?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const { clone } = await searchParams;
  const ctx = await requireOrgContext(orgSlug);
  if (typeof clone === "string") {
    const found = await readForecasts(() => forecasts().get(ctx, clone));
    return found ? renderForecastForm(ctx, found, "clone", found.forecast) : <AccessDenied />;
  }
  const found = await readForecasts(() => forecasts().overview(ctx));
  return found ? renderForecastForm(ctx, found, "create") : <AccessDenied />;
}
