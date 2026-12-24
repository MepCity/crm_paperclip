import { AccessDenied } from "@/components/shell/access-denied";
import { canViewFeature } from "@/lib/access/settings-gate";
import { renderDashboard } from "@/lib/dashboards/dashboard-page";
import { listDashboards } from "@/lib/dashboards/dashboards";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { OFFERS_DEFAULT_DASHBOARD } from "@/modules/analytics/extras";

export const generateMetadata = titleMetadata("shell.analytics");

/** Opens the first dashboard: the ready-made one, as long as the organization has it. */
export default async function DashboardsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "analytics"))) return <AccessDenied />;
  const items = await listDashboards(ctx);
  const chosen = OFFERS_DEFAULT_DASHBOARD && items.find((item) => item.isDefault);
  return renderDashboard(ctx, (chosen || items[0])?.id ?? null);
}
