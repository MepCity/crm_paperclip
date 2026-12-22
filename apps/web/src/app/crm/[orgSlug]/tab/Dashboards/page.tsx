import { listMembers } from "@crm/core";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import { canViewFeature } from "@/lib/access/settings-gate";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { AnalyticsScreen } from "@/modules/analytics/analytics-screen";
import { createRecordAnalyticsPort } from "@/modules/analytics/record-port";

export const metadata = { title: "Analytics" };

export default async function DashboardsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  if (!(await canViewFeature(await requireOrgContext(orgSlug), "analytics")))
    return <AccessDenied />;
  async function getDashboard() {
    "use server";
    const ctx = await requireOrgContext(orgSlug);
    await requireActionPermission(ctx, { feature: "analytics", action: "view" });
    const members = await listMembers(ctx);
    return createRecordAnalyticsPort(getRecordService(ctx), {
      format: await loadOrganizationFormat(ctx.timeZone),
      ownerNames: new Map(members.map((member) => [member.userId, member.name])),
    }).getDashboard();
  }
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.analytics")} />
      <AnalyticsScreen orgSlug={orgSlug} port={{ getDashboard }} />
    </>
  );
}
