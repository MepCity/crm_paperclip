import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { EmailSettingsScreen } from "@/modules/email-settings/email-settings-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function UnsubscribeLinkPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "emailSettings");
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <EmailSettingsScreen orgSlug={orgSlug} area="unsubscribe-link" />
    </>
  );
}
