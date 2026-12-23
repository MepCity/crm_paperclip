import { listMembers } from "@crm/core";
import { profileChoices } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getWebTabs } from "@/lib/web-tabs";
import { WebTabList } from "@/modules/web-tabs/web-tab-list";

export const generateMetadata = titleMetadata("webTabs.title");

export default async function WebTabsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [tabs, profiles, members] = await Promise.all([
    getWebTabs().list(ctx),
    profileChoices(ctx),
    listMembers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <WebTabList
        orgSlug={orgSlug}
        tabs={tabs}
        profiles={profiles.map(({ id, name }) => ({ id, name }))}
        members={members.map(({ userId, name }) => ({ id: userId, name }))}
      />
    </>
  );
}
