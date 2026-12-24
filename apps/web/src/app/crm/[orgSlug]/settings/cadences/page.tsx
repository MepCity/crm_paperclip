import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFeatureView } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { CadencesListScreen } from "@/modules/cadences/cadences-list-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function CadencesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  await requireFeatureView(orgSlug, "cadences");
  const t = await getUiTranslations();

  return (
    <>
      <PageTitle title={t("setup.items.cadences")} />
      <CadencesListScreen orgSlug={orgSlug} />
    </>
  );
}
