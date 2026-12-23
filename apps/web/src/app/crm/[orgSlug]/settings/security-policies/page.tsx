import { listMembers } from "@crm/core";
import { getAccessSnapshot, listGroups, listRoles } from "@crm/core/access";
import { clientAddress, listSecurityPolicies } from "@crm/core/security";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SecurityPoliciesScreen } from "@/modules/security-policies/security-policies-screen";

export const generateMetadata = titleMetadata("security.policies.title");

export default async function SecurityPoliciesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") notFound();
  const [policies, members, roles, groups] = await Promise.all([
    listSecurityPolicies(ctx),
    listMembers(ctx),
    listRoles(ctx),
    listGroups(ctx),
  ]);
  const named = (items: readonly { id: string; name: string }[]) =>
    items.map(({ id, name }) => ({ id, name }));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SecurityPoliciesScreen
        orgSlug={orgSlug}
        policies={policies}
        address={clientAddress(new Headers(await headers()))}
        choices={{
          user: members.map(({ userId, name, email }) => ({
            id: userId,
            name: `${name} (${email})`,
          })),
          role: named(roles),
          role_and_subordinates: named(roles),
          group: named(groups),
        }}
      />
    </>
  );
}
