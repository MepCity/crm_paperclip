import { FUNCTION_RUNS_LISTED } from "@crm/core/functions/limits";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ScheduleFailures } from "@/modules/functions/failures";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ScheduleFailuresPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [runs, users] = await Promise.all([
    getFunctions().runs(ctx, { failed: true, scheduled: true }, FUNCTION_RUNS_LISTED),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScheduleFailures orgSlug={orgSlug} runs={runs} users={users} />
    </>
  );
}
