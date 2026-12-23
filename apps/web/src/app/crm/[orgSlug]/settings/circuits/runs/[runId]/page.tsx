import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCircuits } from "@/lib/circuits";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { CircuitRunView } from "@/modules/circuits/run-view";

export const generateMetadata = titleMetadata("circuits.runs");

export default async function CircuitRunPage({
  params,
}: {
  params: Promise<{ orgSlug: string; runId: string }>;
}) {
  const { orgSlug, runId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [run, users] = await Promise.all([
    getCircuits()
      .run(ctx, runId)
      .catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found") notFound();
        throw error;
      }),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CircuitRunView key={run.id} orgSlug={orgSlug} run={run} users={users} />
    </>
  );
}
