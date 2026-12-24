import { listMembers } from "@crm/core";
import { closedModules, getAccessSnapshot } from "@crm/core/access";
import { storedModuleNames } from "@crm/core/data-admin";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { AdminToolsScreen } from "@/modules/data-admin/admin-tools-screen";
import { openTools } from "@/server/data-admin/admin-tools";

export const generateMetadata = titleMetadata("setup.items.admin-tools");

export default async function AdminToolsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "dataManagement");
  const [access, members, modules, closed] = await Promise.all([
    getAccessSnapshot(ctx),
    listMembers(ctx),
    storedModuleNames(ctx),
    closedModules(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AdminToolsScreen
        orgSlug={orgSlug}
        tools={openTools(access)}
        users={members.map(({ userId, name }) => ({ id: userId, name }))}
        modules={modules.filter((module) => !closed.has(module))}
      />
    </>
  );
}
