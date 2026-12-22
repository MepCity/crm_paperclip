import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireOrgContext } from "@/lib/session";
import { findVisit } from "@/modules/visits/fixture";
import { VisitDetailScreen } from "@/modules/visits/visits-enabled-screen";

export const metadata = { title: "Visit" };

export default async function VisitDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; visitId: string }>;
}) {
  const { orgSlug, visitId } = await params;
  await requireOrgContext(orgSlug);
  if (!findVisit(visitId)) notFound();
  return (
    <>
      <PageTitle title="Visits" />
      <VisitDetailScreen orgSlug={orgSlug} visitId={visitId} />
    </>
  );
}
