import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { ReviewLogsScreen } from "@/modules/approvals/review-logs-screen";

export const generateMetadata = titleMetadata("shell.my-jobs");

export default async function ApprovalsHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ type?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const { type } = await searchParams;
  await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.my-jobs")} />
      <ReviewLogsScreen orgSlug={orgSlug} type={type === "approval" ? "approval" : "review"} />
    </>
  );
}
