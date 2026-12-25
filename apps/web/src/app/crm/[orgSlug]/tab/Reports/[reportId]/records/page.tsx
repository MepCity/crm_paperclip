import { ForbiddenError } from "@crm/core/errors";
import type { Criteria } from "@crm/core/records";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { Link } from "@/components/ui/link";
import { getUiTranslations } from "@/i18n/request";
import { canViewFeature } from "@/lib/access/settings-gate";
import { isFilterFor, runStoredReport } from "@/lib/definitions/reports";
import { requireOrgContext } from "@/lib/session";
import { calendarQuarterLabel } from "@/modules/reports/present";
import { currentReportId, readyTexts } from "@/modules/reports/ready-made";
import { reportPath, reportTitle } from "@/modules/reports/report-paths";
import { ReportTable } from "@/modules/reports/report-table";

export { generateMetadata } from "../page";

export default async function ReportRecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; reportId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, reportId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await canViewFeature(ctx, "reports"))) return <AccessDenied />;
  const { quarter, empty, filter: rawFilter } = await searchParams;
  const key = empty === "1" ? null : quarter;
  if (key !== null && (typeof key !== "string" || !/^\d{4}-(01|04|07|10)-01$/.test(key)))
    notFound();
  let filter: Criteria | null = null;
  if (rawFilter !== undefined) {
    if (typeof rawFilter !== "string") notFound();
    try {
      filter = JSON.parse(rawFilter);
    } catch {
      notFound();
    }
    if (!filter || !(await isFilterFor(ctx, reportId, filter))) notFound();
  }
  let result: Awaited<ReturnType<typeof runStoredReport>>;
  try {
    result = await runStoredReport(ctx, reportId, { chartGroup: { key }, filter });
  } catch (error) {
    if (error instanceof ForbiddenError) return <AccessDenied />;
    throw error;
  }
  if (!result) notFound();
  const t = await getUiTranslations();
  const id = currentReportId(reportId);
  const ready = readyTexts(id, result);
  const title = reportTitle({ id, name: result.name, ...(ready ? { ready } : {}) }, t);
  return (
    <section className="space-y-4 p-4">
      <PageTitle title={title} />
      <Link href={reportPath(orgSlug, reportId)}>{t("reports.chart.backToReport")}</Link>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p>{key === null ? t("reports.emptyGroup") : calendarQuarterLabel(key, t)}</p>
      <ReportTable result={result} details />
    </section>
  );
}
