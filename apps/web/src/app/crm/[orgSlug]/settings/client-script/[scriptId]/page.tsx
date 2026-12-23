import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getClientScripts, getStaticResources } from "@/lib/client-code";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ScriptEditor } from "@/modules/client-code/script-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ClientScriptPage({
  params,
}: {
  params: Promise<{ orgSlug: string; scriptId: string }>;
}) {
  const { orgSlug, scriptId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const stored = await getClientScripts()
    .get(ctx, scriptId)
    .catch((error) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  const [versions, users, resources] = await Promise.all([
    getClientScripts().versions(ctx, scriptId),
    loadUsers(ctx),
    getStaticResources().list(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScriptEditor
        key={scriptId}
        orgSlug={orgSlug}
        stored={stored}
        versions={versions}
        users={users}
        resources={resources.map(({ id, name }) => ({ id, name }))}
      />
    </>
  );
}
