import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { readDataModel } from "@/lib/data-model";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { DataModelScreen } from "@/modules/data-model/data-model-screen";

export const generateMetadata = titleMetadata("dataModel.title");

export default async function DataModelPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const modules = await readDataModel(ctx);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <DataModelScreen orgSlug={orgSlug} modules={modules} />
    </>
  );
}
