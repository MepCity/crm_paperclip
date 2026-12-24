import { profileChoices } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { CreateModuleScreen } from "@/modules/settings-modules/create-module-screen";
import { CreateTeamModuleScreen } from "@/modules/team-modules/create-screen";

export const generateMetadata = titleMetadata("shell.settings");

/** Nothing is stored before Save, so leaving the page leaves nothing behind. */
export default async function CreateModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{
    moduleType?: string | string[];
    teamspace?: string | string[];
    folder?: string | string[];
  }>;
}) {
  const { orgSlug } = await params;
  const { moduleType = "custom", teamspace, folder } = await searchParams;
  if (moduleType === "team") {
    const ctx = await requireSettingsOrg(orgSlug, "createTeamModule");
    const { spaces, current } = await getTeamspaces().mine(ctx);
    const space =
      spaces.find(({ id }) => id === teamspace) ??
      spaces.find(({ id }) => id === current) ??
      spaces[0];
    if (!space) notFound();
    const inside = space.items?.some((item) => item.kind === "folder" && item.id === folder);
    return (
      <>
        <PageTitle title={shellPageTitle.settings} />
        <CreateTeamModuleScreen
          orgSlug={orgSlug}
          spaces={spaces}
          teamspaceId={space.id}
          folderId={inside && typeof folder === "string" ? folder : null}
        />
      </>
    );
  }
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  if (moduleType !== "custom") notFound();
  const profiles = (await profileChoices(ctx)).map(({ id, name, kind }) => ({ id, name, kind }));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CreateModuleScreen orgSlug={orgSlug} profiles={profiles} />
    </>
  );
}
