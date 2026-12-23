import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { territories } from "@/lib/territories";
import { GroupsScreen } from "@/modules/settings-access/groups-screen";
import { TabbedSettingsPage } from "@/modules/settings-access/settings-tabs";
import { AccessPage, canManageAccess } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("shell.settings");

export default async function GroupsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const named = (await canManageAccess(orgSlug))
    ? await territories(await requireOrgContext(orgSlug)).names()
    : [];
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessPage orgSlug={orgSlug}>
        <TabbedSettingsPage set="users" orgSlug={orgSlug}>
          <GroupsScreen orgSlug={orgSlug} territories={named} />
        </TabbedSettingsPage>
      </AccessPage>
    </>
  );
}
