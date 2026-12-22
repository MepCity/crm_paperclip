import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { getWebforms } from "@/lib/webforms";
import { WebformBuilderScreen } from "@/modules/webforms/webform-builder-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WebformEmbedPage({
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
      <WebformBuilderScreen orgSlug={orgSlug} formId={id} initialEmbedOpen />
    </>
  );
}
