import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { reportBuilderActions } from "@/lib/definitions/bound-actions";
import { definitionPorts } from "@/lib/definitions/ports";
import { listReportItems } from "@/lib/definitions/reports";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ReportEditScreen } from "@/modules/reports/report-edit-screen";

export const generateMetadata = titleMetadata("app.titles.report");

export default async function ReportEditPage({
  params,
}: {
  params: Promise<{ orgSlug: string; reportId: string }>;
}) {
  const { orgSlug, reportId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const result = await (await definitionPorts()).reports.get(ctx, reportId);
  if (!result.ok) {
    if (result.error.code === "not_found") notFound();
    throw new Error("Report unavailable");
  }
  const items = await listReportItems(ctx);
  if (!items.find((item) => item.id === reportId)?.canManage) return <AccessDenied />;
  return (
    <ReportEditScreen
      orgSlug={orgSlug}
      definition={result.value}
      folders={[...new Set(items.map((item) => item.folder).filter(Boolean))]}
      actions={reportBuilderActions(orgSlug)}
    />
  );
}
