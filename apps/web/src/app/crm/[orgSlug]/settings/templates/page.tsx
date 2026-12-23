import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { EmailTemplatesScreen } from "@/modules/email-templates/email-templates-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function TemplatesSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ type?: string }>;
}) {
  const { orgSlug } = await params;
  await requireSettingsOrg(orgSlug, "manageTemplates");
  const { type = "email" } = await searchParams;

  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <EmailTemplatesScreen initialType={type} orgSlug={orgSlug} />
      </ApiProvider>
    </>
  );
}
