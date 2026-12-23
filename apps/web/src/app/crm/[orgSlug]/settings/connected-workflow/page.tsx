import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getConnectedWorkflows } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ConnectedList } from "@/modules/connected-workflows/connected-list";

export const generateMetadata = titleMetadata("connected.title");

export default async function ConnectedWorkflowsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [workflows, users] = await Promise.all([getConnectedWorkflows().list(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ConnectedList orgSlug={orgSlug} workflows={workflows} users={users} />
    </>
  );
}
