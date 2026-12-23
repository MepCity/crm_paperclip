import { audienceChoices } from "@crm/core/audience";
import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { TeamspaceEditor } from "@/modules/teamspaces/teamspace-editor";

export const generateMetadata = titleMetadata("teamspaces.edit");

export default async function EditTeamspacePage({
  params,
}: {
  params: Promise<{ orgSlug: string; spaceId: string }>;
}) {
  const { orgSlug, spaceId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  // Answers only a manager or the administrator of the teamspace; the ready-made one is no UUID.
  const space = await getTeamspaces()
    .get(ctx, spaceId)
    .catch((error) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamspaceEditor
        key={`${space.id}:${space.revision}`}
        orgSlug={orgSlug}
        space={space}
        userId={ctx.userId}
        choices={await audienceChoices(ctx)}
      />
    </>
  );
}
