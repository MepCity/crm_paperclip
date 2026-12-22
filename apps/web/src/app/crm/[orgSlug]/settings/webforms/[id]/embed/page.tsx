import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { getWebforms } from "@/lib/webforms";
import { WebformBuilderScreen } from "@/modules/webforms/webform-builder-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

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
