import { audienceChoices } from "@crm/core/audience";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { TeamspaceList } from "@/modules/teamspaces/teamspace-list";

export const generateMetadata = titleMetadata("teamspaces.title");

/** Open to managers, and to the administrator of a teamspace, who sees only their own. */
export default async function TeamspacesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const { spaces, isManager } = await getTeamspaces().list(ctx);
  if (!isManager && !spaces.length) notFound();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamspaceList
        orgSlug={orgSlug}
        spaces={spaces}
        choices={await audienceChoices(ctx)}
        isManager={isManager}
      />
    </>
  );
}
