import { getAccessSnapshot } from "@crm/core/access";
import { listTrustedDomains } from "@crm/core/security";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { TrustedDomainScreen } from "@/modules/trusted-domain/trusted-domain-screen";

export const generateMetadata = titleMetadata("security.domains.title");

export default async function TrustedDomainPage({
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
      <TrustedDomainScreen orgSlug={orgSlug} domains={await listTrustedDomains(ctx)} />
    </>
  );
}
