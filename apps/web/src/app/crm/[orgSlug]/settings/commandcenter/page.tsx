import { getAccessSnapshot } from "@crm/core/access";
import { redirect } from "next/navigation";
import { requireFeatureView } from "@/lib/access/settings-gate";

export default async function CommandCenterPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireFeatureView(orgSlug, "journeys");
  const admin = (await getAccessSnapshot(ctx)).profileKind === "administrator";
  redirect(`/crm/${orgSlug}/settings/commandcenter/${admin ? "path-finder" : "journey-builder"}`);
}
