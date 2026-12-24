import { isAppError } from "@crm/core/errors";
import { getPathFinder } from "@crm/core/path-finder";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireFeatureView } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { PathFinderOverview, type StageFields } from "@/modules/path-finder/path-finder-overview";

export const generateMetadata = titleMetadata("shell.settings");

export default async function PathFinderDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireFeatureView(orgSlug, "journeys");
  const finder = await getPathFinder(ctx, id).catch((error) => {
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  });
  const records = getRecordService(ctx);
  const fields: StageFields = Object.fromEntries(
    await Promise.all(
      [...new Set(finder.stages.map(({ module }) => module))].map(async (module) => {
        // A module that is hidden from this person shows its API names only.
        const known = await records.getModule(module).catch((error) => {
          if (isAppError(error)) return { fields: [] };
          throw error;
        });
        return [module, known.fields] as const;
      }),
    ),
  );
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("modules.journeys.list.pathFinderTab")} />
      <PathFinderOverview orgSlug={orgSlug} finder={finder} fields={fields} />
    </>
  );
}
