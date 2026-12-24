import { isTeamModule, MANAGED_SYSTEM_FIELDS, teamModuleSettings } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireModuleConfiguration } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { TeamProfilesScreen } from "@/modules/team-modules/profiles-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function TeamProfilesPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module: segment } = await params;
  const module = decodeURIComponent(segment);
  const ctx = await requireModuleConfiguration(orgSlug, module);
  if (!(await isTeamModule(ctx, module))) notFound();
  const [{ revision, profiles }, { fields }] = await Promise.all([
    teamModuleSettings(ctx, module),
    getRecordService(ctx).getModule(module),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <TeamProfilesScreen
        orgSlug={orgSlug}
        module={module}
        revision={revision}
        profiles={profiles}
        fields={fields
          .filter(({ views, apiName }) => views.view && apiName !== "id")
          .map(({ apiName, label, required, custom }) => ({
            ...{ apiName, label, required, custom },
            managed: MANAGED_SYSTEM_FIELDS.includes(apiName),
          }))}
      />
    </>
  );
}
