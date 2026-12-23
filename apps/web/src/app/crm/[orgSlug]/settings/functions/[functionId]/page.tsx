import { AUTOMATION_MODULES } from "@crm/core/automation";
import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { FunctionEditor } from "@/modules/functions/function-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FunctionPage({
  params,
}: {
  params: Promise<{ orgSlug: string; functionId: string }>;
}) {
  const { orgSlug, functionId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const functions = getFunctions();
  const stored = await functions.get(ctx, functionId).catch((error) => {
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  });
  const [uses, runs, versions, users] = await Promise.all([
    functions.uses(ctx, functionId),
    functions.runs(ctx, { functionId }),
    functions.versions(ctx, functionId),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FunctionEditor
        key={functionId}
        orgSlug={orgSlug}
        stored={stored}
        uses={uses}
        runs={runs}
        versions={versions}
        users={users}
        modules={AUTOMATION_MODULES}
      />
    </>
  );
}
