import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getStaticResources } from "@/lib/client-code";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ResourceList } from "@/modules/client-code/resource-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function StaticResourcesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [resources, users] = await Promise.all([getStaticResources().list(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ResourceList orgSlug={orgSlug} resources={resources} users={users} />
    </>
  );
}
