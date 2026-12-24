import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { reportBuilderActions } from "@/lib/definitions/bound-actions";
import { listReportItems, storedInput } from "@/lib/definitions/reports";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ReportEditScreen } from "@/modules/reports/report-edit-screen";
import { storedFolder } from "@/modules/reports/report-paths";

export const generateMetadata = titleMetadata("app.titles.report");

export default async function ReportEditPage({
  params,
}: {
  params: Promise<{ orgSlug: string; reportId: string }>;
}) {
  const { orgSlug, reportId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const stored = await storedInput(ctx, reportId);
  if (!stored) notFound();
  const items = await listReportItems(ctx);
  if (!items.find((item) => item.id === reportId)?.canEdit) return <AccessDenied />;
  return (
    <ReportEditScreen
      orgSlug={orgSlug}
      definition={{ ...stored.input, id: reportId, revision: stored.revision }}
      folders={[...new Set(items.map(storedFolder).filter(Boolean))]}
      actions={reportBuilderActions(orgSlug)}
    />
  );
}
