import { getRejectReasons } from "@crm/core/approvals";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { ReasonSettings } from "@/modules/approvals/reason-settings";

export const generateMetadata = titleMetadata("shell.settings");

export default async function RejectReasonsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [list, t] = await Promise.all([getRejectReasons(ctx), getUiTranslations()]);
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ReasonSettings orgSlug={orgSlug} list={list} />
    </>
  );
}
