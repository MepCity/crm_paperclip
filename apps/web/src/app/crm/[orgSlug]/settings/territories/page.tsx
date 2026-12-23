import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { territories } from "@/lib/territories";
import { loadUsers } from "@/modules/automation-rules/load";
import { TerritoryList } from "@/modules/territories/territory-list";
import { requireAccessManager } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("territories.title");

export default async function TerritoriesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireAccessManager(orgSlug);
  const [overview, users] = await Promise.all([territories(ctx).overview(), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TerritoryList orgSlug={orgSlug} users={users} {...overview} />
    </>
  );
}
