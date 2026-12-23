import { listVariables } from "@crm/core/variables";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { VariablesScreen } from "@/modules/developer/variables-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function VariablesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [groups, users] = await Promise.all([listVariables(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <VariablesScreen orgSlug={orgSlug} groups={groups} users={users} />
    </>
  );
}
