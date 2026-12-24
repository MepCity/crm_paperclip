import { closedModules } from "@crm/core/access";
import { REPORT_MODULES } from "@crm/core/definitions/report-relations";
import { isAppError } from "@crm/core/errors";
import { getQuery } from "@crm/core/queries";
import { madeModuleNames } from "@crm/core/records/made";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { QueryEditor } from "@/modules/developer/query-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function QueryPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; queryId: string }>;
  searchParams: Promise<{ name?: string | string[]; apiName?: string | string[] }>;
}) {
  const asked = await searchParams;
  const text = (value?: string | string[]) => (typeof value === "string" ? value : "");
  const { orgSlug, queryId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [stored, users, made, closed] = await Promise.all([
    queryId === "new"
      ? null
      : getQuery(ctx, queryId).catch((error) => {
          if (isAppError(error) && error.code === "not_found") notFound();
          throw error;
        }),
    loadUsers(ctx),
    madeModuleNames(ctx),
    closedModules(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <QueryEditor
        key={queryId}
        orgSlug={orgSlug}
        stored={stored}
        names={{ name: text(asked.name), apiName: text(asked.apiName) }}
        users={users}
        modules={[...REPORT_MODULES, ...made].filter((module) => !closed.has(module))}
      />
    </>
  );
}
