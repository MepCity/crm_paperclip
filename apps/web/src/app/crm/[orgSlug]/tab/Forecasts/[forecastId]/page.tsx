import { OPEN_CATEGORIES } from "@crm/core/forecasts/model";
import { findNode } from "@crm/core/forecasts/tree";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { english } from "@/i18n/catalogs";
import { forecastActions } from "@/lib/forecasts/bound-actions";
import { readForecasts } from "@/lib/forecasts/read";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ForecastScreen } from "@/modules/forecasts/forecast-screen";
import { forecasts } from "@/server/forecasts/service";

export const generateMetadata = titleMetadata("shell.forecasts");

const PAGE_SIZE = 50;
const CATEGORIES = ["open", "closed", "omitted", ...OPEN_CATEGORIES] as const;

/** One forecast; `node` and `category` open the deals behind a number. */
export default async function ForecastPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; forecastId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, forecastId } = await params;
  const query = await searchParams;
  const ctx = await requireOrgContext(orgSlug);
  const found = await readForecasts(() => forecasts().get(ctx, forecastId));
  if (!found) return <AccessDenied />;
  const node =
    typeof query.node === "string" ? findNode(found.forecast.tree, query.node) : undefined;
  const category = CATEGORIES.find((item) => item === query.category);
  const page = Math.max(1, Math.trunc(Number(query.page)) || 1);
  const drill = node && {
    node: node.id,
    category,
    page,
    pageSize: PAGE_SIZE,
    result: await forecasts().deals(ctx, forecastId, {
      node: node.id,
      ...(category ? { category } : {}),
      page,
      pageSize: PAGE_SIZE,
    }),
  };
  return (
    <>
      <PageTitle title={english.shell.forecasts} />
      <ForecastScreen
        orgSlug={orgSlug}
        forecast={found.forecast}
        manages={found.manages}
        drill={drill}
        actions={forecastActions(orgSlug)}
      />
    </>
  );
}
