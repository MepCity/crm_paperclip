import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFound } from "@/lib/access/require-found";
import { requireFeatureView } from "@/lib/access/settings-gate";
import { getJourneys } from "@/lib/journeys";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { JourneyReportScreen } from "@/modules/journeys/journey-report-screen";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function JourneyReportPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireFeatureView(orgSlug, "journeys");
  await requireFound(id, (key) => getJourneys().getJourney(ctx, key));
  const t = await getUiTranslations();

  return (
    <>
      <PageTitle title={t("modules.journeys.list.title")} />
      <JourneyReportScreen orgSlug={orgSlug} journeyId={id} />
    </>
  );
}
