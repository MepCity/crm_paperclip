import { ForbiddenError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { findDashboard, listComponentRecords } from "@/lib/dashboards/dashboards";
import { requireOrgContext } from "@/lib/session";
import { readRecordsRequest } from "@/modules/analytics/paths";
import { ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";
import { RecordsScreen } from "@/modules/analytics/records-screen";

export { generateMetadata } from "../../page";

export default async function DashboardRecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; dashboardId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, dashboardId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "analytics"))) return <AccessDenied />;
  const request = readRecordsRequest(await searchParams);
  const dashboard = request && (await findDashboard(ctx, dashboardId));
  if (!dashboard) notFound();
  let found: Awaited<ReturnType<typeof listComponentRecords>>;
  try {
    found = await listComponentRecords(ctx, dashboard, request);
  } catch (error) {
    if (error instanceof ForbiddenError) return <AccessDenied />;
    throw error;
  }
  if (!found) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      <RecordsScreen
        orgSlug={orgSlug}
        dashboardId={dashboardId}
        readyMade={dashboardId === ORG_OVERVIEW_ID}
        component={found.component}
        result={found.result}
      />
    </>
  );
}
