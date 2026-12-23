import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { Failures } from "@/modules/functions/failures";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ScheduleFailuresPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [runs, users] = await Promise.all([
    getFunctions().runs(ctx, { failed: true, scheduled: true }, 200),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <Failures orgSlug={orgSlug} page="schedules" runs={runs} users={users} />
    </>
  );
}
