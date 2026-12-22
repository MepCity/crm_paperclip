import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getApprovals } from "@/lib/approvals";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { ApprovalProcessFormScreen } from "@/modules/approvals/approval-process-form-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function EditApprovalProcessPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  await requireFound(id, (key) => getApprovals().processes.get(ctx, "approval", key));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApprovalProcessFormScreen orgSlug={orgSlug} processId={id} />
    </>
  );
}
