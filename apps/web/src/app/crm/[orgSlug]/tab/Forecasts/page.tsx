import { getFiscalYear, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { findNode, isMismatch, openValue } from "@crm/core/forecasts/tree";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { english } from "@/i18n/catalogs";
import { forecastActions } from "@/lib/forecasts/bound-actions";
import { readForecasts } from "@/lib/forecasts/read";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ForecastsScreen } from "@/modules/forecasts/forecasts-screen";
import type { ForecastLine } from "@/modules/forecasts/port";
import { forecasts } from "@/server/forecasts/service";

export const generateMetadata = titleMetadata("shell.forecasts");

export default async function ForecastsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const query = await searchParams;
  const ctx = await requireOrgContext(orgSlug);
  const found = await readForecasts(() => forecasts().overview(ctx));
  if (!found) return <AccessDenied />;
  const [access, fiscal, names] = await Promise.all([
    getAccessSnapshot(ctx),
    getFiscalYear(ctx.orgId),
    userNameMap(ctx),
  ]);
  const administrator =
    access.profileKind === "administrator" || access.permissions.admin.userManagement;
  const text = (name: string) => (typeof query[name] === "string" ? query[name] : "");
  const filter = {
    measure: text("measure"),
    year: text("year"),
    node: findNode(found.hierarchy, text("node")) ? text("node") : found.hierarchy.id,
    archived: text("archived") === "1",
  };
  const shown = found.forecasts.filter(
    (forecast) =>
      (forecast.state === "archived") === filter.archived &&
      (!filter.measure || forecast.measure === filter.measure) &&
      (!filter.year || String(forecast.year) === filter.year),
  );
  const lines = shown.flatMap(({ tree, ...forecast }): ForecastLine[] => {
    const node = filter.node === found.hierarchy.id ? tree : findNode(tree, filter.node);
    if (!node) return [];
    const { id, name, measure, unit, year, number, from, to, state, locked, currency } = forecast;
    return [
      {
        ...{ id, name, measure, unit, year, number, from, to, state, locked, currency },
        target: node.target.amount,
        mismatch: isMismatch(node) ? node.split : null,
        achieved: node.figures.closed ?? { count: 0, value: 0 },
        open: openValue(node.figures),
      },
    ];
  });
  return (
    <>
      <PageTitle title={english.shell.forecasts} />
      <ForecastsScreen
        orgSlug={orgSlug}
        settings={found.settings}
        byTerritory={found.byTerritory}
        byManager={found.byManager}
        splits={found.splits}
        stages={administrator ? await forecasts().stages(ctx) : []}
        fiscal={{
          settings: fiscal.settings,
          updatedBy: fiscal.updatedBy && (names.get(fiscal.updatedBy) ?? null),
        }}
        lines={lines}
        years={[...new Set(found.forecasts.map((forecast) => forecast.year))].sort((a, b) => b - a)}
        hasArchived={found.forecasts.some((forecast) => forecast.state === "archived")}
        hierarchy={found.hierarchy}
        filter={filter}
        administrator={administrator}
        manages={found.manages}
        actions={forecastActions(orgSlug)}
      />
    </>
  );
}
