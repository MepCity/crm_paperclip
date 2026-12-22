import { getRole } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { requireFound } from "@/lib/access/require-found";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { RoleDetailScreen } from "@/modules/settings-access/roles-screen";
import { TabbedSettingsPage } from "@/modules/settings-access/settings-tabs";
import { AccessPage, canManageAccess } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("shell.settings");

export default async function RoleDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; roleId: string }>;
}) {
  const { orgSlug, roleId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if (await canManageAccess(orgSlug)) await requireFound(roleId, (key) => getRole(ctx, key));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessPage orgSlug={orgSlug}>
        <TabbedSettingsPage set="roles" orgSlug={orgSlug}>
          <RoleDetailScreen orgSlug={orgSlug} roleId={roleId} />
        </TabbedSettingsPage>
      </AccessPage>
    </>
  );
}
