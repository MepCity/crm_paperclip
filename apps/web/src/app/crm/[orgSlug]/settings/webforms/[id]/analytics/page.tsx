import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { getWebforms } from "@/lib/webforms";
import { WebformAnalyticsScreen } from "@/modules/webforms/webform-analytics-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WebformAnalyticsPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageWebforms");
  await requireFound(id, (key) => getWebforms().getForm(ctx, key));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <WebformAnalyticsScreen orgSlug={orgSlug} formId={id} />
      </ApiProvider>
    </>
  );
}
