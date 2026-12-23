import { audienceChoices } from "@crm/core/audience";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { TeamspaceEditor } from "@/modules/teamspaces/teamspace-editor";

export const generateMetadata = titleMetadata("teamspaces.new");

export default async function CreateTeamspacePage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageTeamspace");
  const [{ spaces }, choices] = await Promise.all([
    getTeamspaces().list(ctx),
    audienceChoices(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamspaceEditor
        orgSlug={orgSlug}
        number={spaces.length}
        userId={ctx.userId}
        choices={choices}
      />
    </>
  );
}
