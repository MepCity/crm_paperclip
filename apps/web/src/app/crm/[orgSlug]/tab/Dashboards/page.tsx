import { AccessDenied } from "@/components/shell/access-denied";
import { canViewFeature } from "@/lib/access/settings-gate";
import { renderDashboard } from "@/lib/dashboards/dashboard-page";
import { listDashboards } from "@/lib/dashboards/dashboards";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";

export const generateMetadata = titleMetadata("shell.analytics");

/** Opens the person's default dashboard. */
export default async function DashboardsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "analytics"))) return <AccessDenied />;
  const chosen = (await listDashboards(ctx)).find((item) => item.isDefault);
  return renderDashboard(ctx, chosen?.id ?? ORG_OVERVIEW_ID);
}
