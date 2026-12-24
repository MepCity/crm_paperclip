import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { openAbm } from "@/lib/access/abm-page";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { AbmOverviewScreen } from "@/modules/abm/overview-screen";

export const generateMetadata = titleMetadata("abm.title");

export default async function AbmPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { ctx, service, rights } = await openAbm(orgSlug);
  if (!rights.view) return <AccessDenied />;
  const [overview, t] = await Promise.all([
    service.overview(getRecordService(ctx)),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t("abm.title")} />
      <AbmOverviewScreen orgSlug={orgSlug} overview={overview} rights={rights} />
    </>
  );
}
