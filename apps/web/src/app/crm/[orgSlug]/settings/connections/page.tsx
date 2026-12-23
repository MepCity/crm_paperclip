import { listConnections, secretsReady } from "@crm/core/connections";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ConnectionsScreen } from "@/modules/developer/connections-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ConnectionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [connections, users] = await Promise.all([listConnections(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ConnectionsScreen
        orgSlug={orgSlug}
        connections={connections}
        users={users}
        ready={secretsReady()}
      />
    </>
  );
}
