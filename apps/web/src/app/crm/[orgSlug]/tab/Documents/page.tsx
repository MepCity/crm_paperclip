import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { DocumentsHttpScreen } from "@/modules/documents/documents-screen";

export const generateMetadata = titleMetadata("shell.documents");

export default async function DocumentsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  await requireOrgContext(orgSlug);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.documents")} />
      <DocumentsHttpScreen orgSlug={orgSlug} />
    </>
  );
}
