import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { dashboardActions } from "@/lib/dashboards/bound-actions";
import { editorContext } from "@/lib/dashboards/dashboard-page";
import { listDashboards } from "@/lib/dashboards/dashboards";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ManageDashboardsScreen } from "@/modules/analytics/manage-screen";

export const generateMetadata = titleMetadata("dashboards.manage.title");

export default async function ManageDashboardsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "analytics"))) return <AccessDenied />;
  const [items, t] = await Promise.all([listDashboards(ctx), getUiTranslations()]);
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      <ManageDashboardsScreen
        orgSlug={orgSlug}
        userId={ctx.userId}
        items={items}
        editor={await editorContext(ctx, items)}
        now={new Date().toISOString()}
        actions={dashboardActions(orgSlug)}
      />
    </>
  );
}
