import { listMembers, type OrgContext } from "@crm/core";
import { madeModuleNames } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { shareSubjects } from "@/lib/share-subjects";
import { AnalyticsScreen } from "@/modules/analytics/analytics-screen";
import type { EditorContext } from "@/modules/analytics/dashboard-editor";
import { EmptyAnalytics } from "@/modules/analytics/empty-analytics";
import type { DashboardListItem } from "@/modules/analytics/port";
import { REPORT_MODULES } from "@/modules/reports/report-actions";
import { dashboardActions } from "./bound-actions";
import {
  dashboardAccess,
  dashboardPort,
  findDashboard,
  listDashboards,
  reportSources,
  savedWideFilter,
} from "./dashboards";

/** What building a dashboard needs; null for somebody who may only look. */
export async function editorContext(
  ctx: OrgContext,
  items: readonly DashboardListItem[],
): Promise<EditorContext | null> {
  const access = await dashboardAccess(ctx);
  if (!access.canManage) return null;
  return {
    people: (await listMembers(ctx)).map(({ userId, name }) => ({ id: userId, name })),
    folders: [...new Set(items.map((item) => item.folder).filter(Boolean))].sort(),
    subjects: await shareSubjects(ctx),
    reports: await reportSources(ctx),
    modules: [...REPORT_MODULES, ...(await madeModuleNames(ctx))].filter(access.canViewModule),
  };
}

/**
 * One dashboard with everything its screen needs; null when it is not there for this person.
 * Without an id: the screen of somebody who has no dashboard at all.
 */
export async function renderDashboard(
  ctx: OrgContext,
  id: string | null,
  /** The only component to show. */
  only?: string,
) {
  const [view, items, access, t] = await Promise.all([
    id === null ? null : findDashboard(ctx, id),
    listDashboards(ctx),
    dashboardAccess(ctx),
    getUiTranslations(),
  ]);
  if (!view && id !== null) return null;
  if (only && !view?.components.some((item) => item.id === only)) return null;
  const savedFilter = view && (await savedWideFilter(ctx, view));
  const editor = await editorContext(ctx, items);
  // The last visit is a convenience: a failure must not disturb the dashboard.
  if (view) await (await dashboardPort()).setViewed(ctx, view.id).catch(() => undefined);
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      {view ? (
        <AnalyticsScreen
          key={`${view.id} ${only ?? ""}`}
          orgSlug={ctx.orgSlug}
          userId={ctx.userId}
          items={items}
          view={view}
          savedFilter={savedFilter}
          only={only ?? null}
          editor={editor}
          canExport={access.canExport}
          actions={dashboardActions(ctx.orgSlug)}
        />
      ) : (
        <EmptyAnalytics
          orgSlug={ctx.orgSlug}
          editor={editor}
          actions={dashboardActions(ctx.orgSlug)}
        />
      )}
    </>
  );
}
