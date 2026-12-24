import { clientCodeEnabled } from "@crm/core/client-code";
import { SCRIPT_PAGES } from "@crm/core/client-code/model";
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
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, query] = await Promise.all([params, searchParams]);
  const page = SCRIPT_PAGES.find((id) => id === query.page) ?? "create";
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
        createFor={
          query.create && typeof query.module === "string"
            ? { module: query.module, page }
            : undefined
        }
      />
    </>
  );
}
