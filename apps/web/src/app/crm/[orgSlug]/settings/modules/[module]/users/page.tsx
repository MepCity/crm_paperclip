import { isTeamModule, teamModuleCandidates, teamModuleSettings } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { TeamUsersScreen } from "@/modules/team-modules/users-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function TeamUsersPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const module = decodeURIComponent(segment);
  const ctx = await requireModuleConfiguration(orgSlug, module);
  if (!(await isTeamModule(ctx, module))) notFound();
  const [{ members }, candidates] = await Promise.all([
    teamModuleSettings(ctx, module),
    teamModuleCandidates(ctx, module),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamUsersScreen
        orgSlug={orgSlug}
        module={module}
        members={members}
        candidates={candidates}
      />
    </>
  );
}
