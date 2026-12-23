import { clientCodeEnabled } from "@crm/core/client-code";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getClientScripts } from "@/lib/client-code";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ScriptList } from "@/modules/client-code/script-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ClientScriptsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [scripts, users, enabled] = await Promise.all([
    getClientScripts().list(ctx),
    loadUsers(ctx),
    clientCodeEnabled(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScriptList
        orgSlug={orgSlug}
        scripts={scripts.map(({ code: _code, ...script }) => script)}
        users={users}
        enabled={enabled}
      />
    </>
  );
}
