import { RUN_STATUSES } from "@crm/core/circuits";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCircuits } from "@/lib/circuits";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { CircuitRunList } from "@/modules/circuits/run-list";

export const generateMetadata = titleMetadata("circuits.runs");

export default async function CircuitRunsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const { circuit, status } = await searchParams;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const circuitId = typeof circuit === "string" ? circuit : "";
  const wanted = RUN_STATUSES.find((known) => known === status);
  const [runs, circuits, users] = await Promise.all([
    getCircuits().runs(ctx, { circuitId: circuitId || undefined, status: wanted }),
    getCircuits().list(ctx),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CircuitRunList
        orgSlug={orgSlug}
        runs={runs}
        circuits={circuits.map(({ id, name }) => ({ id, name }))}
        users={users}
        filter={{ circuit: circuitId, status: wanted ?? "" }}
      />
    </>
  );
}
