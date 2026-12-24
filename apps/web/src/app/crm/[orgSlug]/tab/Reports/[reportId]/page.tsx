import { ForbiddenError } from "@crm/core/errors";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { reportItemActions } from "@/lib/definitions/bound-actions";
import { listReportItems, reportAccess, runStoredReport } from "@/lib/definitions/reports";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { currentReportId } from "@/modules/reports/ready-made";
import { reportPath, reportTitle } from "@/modules/reports/report-paths";
import { ReportResultScreen } from "@/modules/reports/report-result-screen";

export const generateMetadata = titleMetadata("app.titles.report");

export default async function ReportPage({
  params,
}: {
  params: Promise<{ orgSlug: string; reportId: string }>;
}) {
  const { orgSlug, reportId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "reports"))) return <AccessDenied />;
  const current = currentReportId(reportId);
  if (current !== reportId) redirect(reportPath(orgSlug, current));
  let result: Awaited<ReturnType<typeof runStoredReport>>;
  try {
    result = await runStoredReport(ctx, reportId);
  } catch (error) {
    if (error instanceof ForbiddenError) return <AccessDenied />;
    throw error;
  }
  const item = (await listReportItems(ctx)).find((row) => row.id === reportId && !row.deleted);
  if (!result || !item) notFound();
  const [access, t] = await Promise.all([reportAccess(ctx), getUiTranslations()]);
  return (
    <>
      <PageTitle title={reportTitle(item, t)} />
      <ReportResultScreen
        orgSlug={orgSlug}
        initialResult={result}
        item={item}
        canExport={access.canExport}
        actions={reportItemActions(orgSlug)}
      />
    </>
  );
}
