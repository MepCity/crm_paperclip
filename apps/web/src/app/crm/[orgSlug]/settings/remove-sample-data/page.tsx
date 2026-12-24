import { findSampleData } from "@crm/core/records/sample-data";
import { PageTitle } from "@/components/shell/page-title";
import { requireAdministratorOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SampleDataScreen } from "@/modules/data-admin/sample-data-screen";

export const generateMetadata = titleMetadata("setup.items.remove-sample-data");

export default async function RemoveSampleDataPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { modules, count, kept } = await findSampleData(await requireAdministratorOrg(orgSlug));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SampleDataScreen
        orgSlug={orgSlug}
        modules={modules.map(({ module, ids }) => ({ module, count: ids.length }))}
        count={count}
        kept={kept}
      />
    </>
  );
}
