import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getWebTabs } from "@/lib/web-tabs";
import { editorChoices } from "@/modules/web-tabs/load";
import { WebTabEditor } from "@/modules/web-tabs/web-tab-editor";

export const generateMetadata = titleMetadata("webTabs.edit");

export default async function EditWebTabPage({
  params,
}: {
  params: Promise<{ orgSlug: string; tabId: string }>;
}) {
  const { orgSlug, tabId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  await requireFound(tabId, (id) => getWebTabs().get(ctx, id));
  const [tab, choices] = await Promise.all([getWebTabs().get(ctx, tabId), editorChoices(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WebTabEditor key={`${tab.id}:${tab.revision}`} orgSlug={orgSlug} tab={tab} {...choices} />
    </>
  );
}
