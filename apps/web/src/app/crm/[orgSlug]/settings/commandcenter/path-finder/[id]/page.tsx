import { isAppError } from "@crm/core/errors";
import {
  getPathFinder,
  pathFinderReports,
  pathFinderTrails,
  pathFinderVisits,
} from "@crm/core/path-finder";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireAdministratorOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { pathFinderModules, visibleTrailRecords } from "@/lib/path-finder";
import { finderUrl } from "@/modules/path-finder/api";
import { PathFinderEditor } from "@/modules/path-finder/path-finder-editor";
import { PathFinderOverview } from "@/modules/path-finder/path-finder-overview";
import { PathFinderRecords } from "@/modules/path-finder/path-finder-records";
import { PathFinderReports } from "@/modules/path-finder/path-finder-reports";

export const generateMetadata = titleMetadata("shell.settings");

function missing(error: unknown): never {
  if (isAppError(error) && error.code === "not_found") notFound();
  throw error;
}

function pageOf(value: string | string[] | undefined): number {
  const requested = typeof value === "string" ? Number(value) : 1;
  return Number.isSafeInteger(requested) ? Math.max(0, Math.min(requested - 1, 100_000)) : 0;
}

export default async function PathFinderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug, id }, query, t] = await Promise.all([
    params,
    searchParams,
    getUiTranslations(),
  ]);
  const ctx = await requireAdministratorOrg(orgSlug);
  const finder = await getPathFinder(ctx, id).catch(missing);
  const path = finderUrl(orgSlug, id);
  const title = <PageTitle title={t("modules.journeys.list.pathFinderTab")} />;

  if (query.edit === "1")
    return (
      <>
        {title}
        <PathFinderEditor
          key={finder.updatedAt}
          orgSlug={orgSlug}
          finder={finder}
          modules={await pathFinderModules(ctx)}
        />
      </>
    );

  if (query.tab === "reports") {
    const view = query.view === "sankey" || query.view === "journey" ? query.view : "paths";
    const state = typeof query.state === "string" ? query.state.slice(0, 128) : "";
    const contains =
      view === "paths"
        ? [query.contains ?? []]
            .flat()
            .filter((id) => id.length <= 128)
            .slice(0, 50)
        : [];
    const page = pageOf(query.page);
    const data = await pathFinderReports(
      ctx,
      finder,
      [...new Set([state, ...contains].filter(Boolean))],
      { view, page },
    );
    return (
      <>
        {title}
        <PathFinderOverview orgSlug={orgSlug} finder={finder} modules={{}} tab="reports">
          <PathFinderReports
            key={JSON.stringify(contains)}
            {...{ data, name: finder.name, path, view, state, contains, page }}
          />
        </PathFinderOverview>
      </>
    );
  }

  if (query.tab === "records") {
    const page = pageOf(query.page);
    const detail = typeof query.trail === "string";
    const visits = detail
      ? await pathFinderVisits(ctx, id, String(query.trail)).catch(missing)
      : undefined;
    const { trails, hasMore } = detail
      ? { trails: [], hasMore: false }
      : await pathFinderTrails(ctx, id, page);
    const visible = await visibleTrailRecords(ctx, visits ?? trails.map(({ current }) => current));
    return (
      <>
        {title}
        <PathFinderOverview orgSlug={orgSlug} finder={finder} modules={{}} tab="records">
          <PathFinderRecords
            {...{ path, page, hasMore }}
            trails={trails.map((trail) => ({ ...trail, current: visible(trail.current) }))}
            {...(visits ? { visits: visits.map(visible) } : {})}
          />
        </PathFinderOverview>
      </>
    );
  }

  const modules = await pathFinderModules(
    ctx,
    finder.stages.flatMap(({ touchpoints }) => touchpoints.map(({ module }) => module)),
  );
  return (
    <>
      {title}
      <PathFinderOverview orgSlug={orgSlug} finder={finder} modules={modules} />
    </>
  );
}
