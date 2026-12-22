import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getApprovals } from "@/lib/approvals";
import { titleMetadata } from "@/lib/page-language";
import { ReviewProcessFormScreen } from "@/modules/approvals/review-process-form-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function EditReviewProcessPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  await requireFound(id, (key) => getApprovals().processes.get(ctx, "review", key));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ReviewProcessFormScreen orgSlug={orgSlug} processId={id} />
    </>
  );
}
