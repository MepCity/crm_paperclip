import { listQueries } from "@crm/core/queries";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { QueryList } from "@/modules/developer/query-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function QueriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [queries, users] = await Promise.all([listQueries(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <QueryList
        orgSlug={orgSlug}
        queries={queries}
        users={users}
        page={tab === "sources" ? "sources" : "queries"}
      />
    </>
  );
}
