import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { ApprovalProcessFormScreen } from "@/modules/approvals/approval-process-form-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function NewApprovalProcessPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageAutomation");
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApprovalProcessFormScreen orgSlug={orgSlug} />
    </>
  );
}
