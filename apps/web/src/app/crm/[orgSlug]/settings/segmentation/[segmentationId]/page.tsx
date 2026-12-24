import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { requireOwnModule } from "@/lib/access/own-module";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { segmentations } from "@/lib/segmentations";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { SegmentationEditor } from "@/modules/segmentation/segmentation-editor";

export const generateMetadata = titleMetadata("segmentation.title");

export default async function SegmentationPage({
  params,
}: {
  params: Promise<{ orgSlug: string; segmentationId: string }>;
}) {
  const { orgSlug, segmentationId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const service = segmentations(ctx);
  const segmentation =
    segmentationId === "new"
      ? undefined
      : await service.get(segmentationId).catch((error) => {
          if (isAppError(error) && error.code === "not_found") notFound();
          throw error;
        });
  const [choices, users] = await Promise.all([service.choices(), loadUsers(ctx)]);
  if (!segmentation && !choices.length) notFound();
  for (const module of segmentation ? [segmentation.module, segmentation.source] : [])
    await requireOwnModule(ctx, module);
  // Of an existing one only its own modules, unless they were deleted since.
  const names = new Set(
    choices.flatMap(({ module, sources }) => [module, ...sources.map((source) => source.module)]),
  );
  const needed = [...names].filter(
    (name) => !segmentation || name === segmentation.module || name === segmentation.source,
  );
  const records = getRecordService(ctx);
  const fields = Object.fromEntries(
    await Promise.all(
      needed.map(async (name) => [name, (await records.getModule(name)).fields] as const),
    ),
  );
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SegmentationEditor
        key={segmentationId}
        orgSlug={orgSlug}
        choices={choices}
        fields={fields}
        users={users}
        segmentation={segmentation}
      />
    </>
  );
}
