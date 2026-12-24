import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { reportBuilderActions, reportItemActions } from "@/lib/definitions/bound-actions";
import { listReportItems, reportAccess } from "@/lib/definitions/reports";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ReportsScreen } from "@/modules/reports/reports-screen";

export const generateMetadata = titleMetadata("shell.reports");

export default async function ReportsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "reports"))) return <AccessDenied />;
  const [reports, access, t] = await Promise.all([
    listReportItems(ctx).catch(() => null),
    reportAccess(ctx),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t("shell.reports")} />
      <ReportsScreen
        orgSlug={orgSlug}
        userId={ctx.userId}
        canManage={access.canManage}
        canExport={access.canExport}
        initialReports={reports}
        actions={reportItemActions(orgSlug)}
        builderActions={reportBuilderActions(orgSlug)}
      />
    </>
  );
}
