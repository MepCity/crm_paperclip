import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCircuits } from "@/lib/circuits";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { CircuitList } from "@/modules/circuits/circuit-list";

export const generateMetadata = titleMetadata("circuits.title");

export default async function CircuitsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [circuits, users] = await Promise.all([getCircuits().list(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CircuitList orgSlug={orgSlug} circuits={circuits} users={users} />
    </>
  );
}
