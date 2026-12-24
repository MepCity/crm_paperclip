import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { dashboardActions } from "@/lib/dashboards/bound-actions";
import { dashboardAccess, dashboardTrash } from "@/lib/dashboards/dashboards";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { DeletedDashboardsScreen } from "@/modules/analytics/trash-screen";

export const generateMetadata = titleMetadata("dashboards.trash.title");

/** Only somebody who manages dashboards can delete one, and so take it back. */
export default async function DeletedDashboardsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "analytics")) || !(await dashboardAccess(ctx)).canManage)
    return <AccessDenied />;
  const [trash, t] = await Promise.all([dashboardTrash(ctx), getUiTranslations()]);
  if (!trash.ok) throw new Error("Deleted dashboards unavailable");
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      <DeletedDashboardsScreen
        orgSlug={orgSlug}
        trash={trash.value}
        actions={dashboardActions(orgSlug)}
      />
    </>
  );
}
