import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { editorChoices } from "@/modules/web-tabs/load";
import { WebTabEditor } from "@/modules/web-tabs/web-tab-editor";

export const generateMetadata = titleMetadata("webTabs.create");

export default async function CreateWebTabPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WebTabEditor orgSlug={orgSlug} {...(await editorChoices(ctx))} />
    </>
  );
}
