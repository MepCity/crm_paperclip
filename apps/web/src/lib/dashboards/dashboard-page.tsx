import { listMembers, type OrgContext } from "@crm/core";
import { madeModuleNames } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { shareSubjects } from "@/lib/share-subjects";
import { AnalyticsScreen } from "@/modules/analytics/analytics-screen";
import { EmptyAnalytics } from "@/modules/analytics/empty-analytics";
import { REPORT_MODULES } from "@/modules/reports/report-actions";
import { dashboardActions } from "./bound-actions";
import {
  dashboardAccess,
  findDashboard,
  listDashboards,
  reportSources,
  savedWideFilter,
} from "./dashboards";

/**
 * One dashboard with everything its screen needs; null when it is not there for this person.
 * Without an id: the screen of somebody who has no dashboard at all.
 */
export async function renderDashboard(ctx: OrgContext, id: string | null) {
  const [view, items, access, t] = await Promise.all([
    id === null ? null : findDashboard(ctx, id),
    listDashboards(ctx),
    dashboardAccess(ctx),
    getUiTranslations(),
  ]);
  if (!view && id !== null) return null;
  const savedFilter = view && (await savedWideFilter(ctx, view));
  const editor = access.canManage
    ? {
        people: (await listMembers(ctx)).map(({ userId, name }) => ({ id: userId, name })),
        folders: [...new Set(items.map((item) => item.folder).filter(Boolean))].sort(),
        subjects: await shareSubjects(ctx),
        reports: await reportSources(ctx),
        modules: [...REPORT_MODULES, ...(await madeModuleNames(ctx))].filter(access.canViewModule),
      }
    : null;
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      {view ? (
        <AnalyticsScreen
          key={view.id}
          orgSlug={ctx.orgSlug}
          userId={ctx.userId}
          items={items}
          view={view}
          savedFilter={savedFilter}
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
