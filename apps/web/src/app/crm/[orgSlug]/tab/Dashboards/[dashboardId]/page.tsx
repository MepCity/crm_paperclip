import { MANAGER_HOME_DASHBOARD } from "@crm/core/home-pages/model";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { canViewFeature } from "@/lib/access/settings-gate";
import { renderDashboard } from "@/lib/dashboards/dashboard-page";
import { requireOrgContext } from "@/lib/session";

export { generateMetadata } from "../page";

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ orgSlug: string; dashboardId: string }>;
}) {
  const { orgSlug, dashboardId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  // The components of the manager's home page are nowhere but on that page.
  if (dashboardId === MANAGER_HOME_DASHBOARD) redirect(`/crm/${orgSlug}`);
  if (!(await canViewFeature(ctx, "analytics"))) return <AccessDenied />;
  return (await renderDashboard(ctx, dashboardId)) ?? notFound();
}
