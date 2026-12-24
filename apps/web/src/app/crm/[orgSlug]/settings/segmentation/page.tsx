import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { ofOpenModules } from "@/lib/access/own-module";
import { titleMetadata } from "@/lib/page-language";
import { segmentations } from "@/lib/segmentations";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SegmentationList } from "@/modules/segmentation/segmentation-list";

export const generateMetadata = titleMetadata("segmentation.title");

/** For administrators only, like functions: no profile key opens it to others. */
export default async function SegmentationsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const service = segmentations(ctx);
  const [items, choices] = await Promise.all([
    ofOpenModules(ctx, service.list()),
    service.choices(),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SegmentationList orgSlug={orgSlug} items={items} canCreate={choices.length > 0} />
    </>
  );
}
