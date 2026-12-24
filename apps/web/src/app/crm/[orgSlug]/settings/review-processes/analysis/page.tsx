import { reviewUsage } from "@crm/core/approvals";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { ReviewAnalysis } from "@/modules/approvals/review-analysis";

export const generateMetadata = titleMetadata("shell.settings");

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function ReviewAnalysisPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, asked] = await Promise.all([params, searchParams]);
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const module = one(asked.module) ?? "";
  const processId = one(asked.process) ?? "";
  const [usage, t] = await Promise.all([
    reviewUsage(ctx, { module: module || undefined, processId: processId || undefined }),
    getUiTranslations(),
  ]);
  const records = getRecordService(ctx);
  const labels: Record<string, Record<string, string>> = {};
  for (const name of new Set(usage.fields.map((row) => row.module))) {
    // A module or a field that is gone, or closed to this person, keeps its technical name.
    const found = await records.getModule(name).catch(() => null);
    labels[name] = Object.fromEntries(
      found?.fields.map(({ apiName, label }) => [apiName, label]) ?? [],
    );
  }
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ReviewAnalysis
        orgSlug={orgSlug}
        usage={usage}
        module={module}
        processId={processId}
        labels={labels}
      />
    </>
  );
}
