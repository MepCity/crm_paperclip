import { getAccessSnapshot } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SupportAccessScreen } from "@/modules/support-access/support-access-screen";

export const generateMetadata = titleMetadata("security.support.title");

export default async function SupportAccessPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") notFound();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SupportAccessScreen orgSlug={orgSlug} />
    </>
  );
}
