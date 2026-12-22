import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { findVisit } from "@/modules/visits/fixture";
import { VisitDetailScreen } from "@/modules/visits/visits-enabled-screen";

export const generateMetadata = titleMetadata("app.titles.visit");

export default async function VisitDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; visitId: string }>;
}) {
  const { orgSlug, visitId } = await params;
  await requireOrgContext(orgSlug);
  if (!findVisit(visitId)) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.visits")} />
      <VisitDetailScreen orgSlug={orgSlug} visitId={visitId} />
    </>
  );
}
