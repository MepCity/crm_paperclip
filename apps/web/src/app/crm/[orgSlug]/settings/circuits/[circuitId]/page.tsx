import { isAppError } from "@crm/core/errors";
import { isFunctionAdmin } from "@crm/core/functions";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCircuits } from "@/lib/circuits";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { CircuitEditor } from "@/modules/circuits/circuit-editor";

export const generateMetadata = titleMetadata("circuits.title");

export default async function CircuitPage({
  params,
}: {
  params: Promise<{ orgSlug: string; circuitId: string }>;
}) {
  const { orgSlug, circuitId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const circuits = getCircuits();
  const circuit = await circuits.get(ctx, circuitId).catch((error: unknown) => {
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  });
  const [others, users, functions] = await Promise.all([
    circuits.choices(ctx),
    loadUsers(ctx),
    isFunctionAdmin(ctx).then(async (admin) =>
      admin
        ? (
            await Promise.all([
              getFunctions().choices(ctx, "standalone"),
              getFunctions().choices(ctx, "automation"),
            ])
          ).flat()
        : null,
    ),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CircuitEditor
        key={circuit.id}
        orgSlug={orgSlug}
        circuit={circuit}
        owner={
          circuit.ownerId &&
          (users.find(({ id }) => id === circuit.ownerId)?.name ?? circuit.ownerId)
        }
        choices={{
          functions,
          circuits: others.filter(({ id }) => id !== circuit.id),
        }}
      />
    </>
  );
}
