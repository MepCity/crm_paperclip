import { listMembers } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getGlobalSetService } from "@/lib/customization";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { GlobalSetsScreen } from "@/modules/global-sets/global-sets-screen";

export const generateMetadata = titleMetadata("settings.globalSets.title");

export default async function GlobalSetsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [sets, members] = await Promise.all([getGlobalSetService(ctx).list(), listMembers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <GlobalSetsScreen
        orgSlug={orgSlug}
        sets={sets}
        members={Object.fromEntries(
          members.map(({ userId, name, email }) => [userId, name || email]),
        )}
      />
    </>
  );
}
