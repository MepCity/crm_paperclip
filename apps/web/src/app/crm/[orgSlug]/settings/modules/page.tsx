import { configures, configuresAny, getAccessSnapshot, profileChoices } from "@crm/core/access";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { permissionAllows } from "@/lib/access/route-permission";
import { getCustomizationService } from "@/lib/customization";
import { getMadeModules } from "@/lib/made-modules";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { listedApiName, settingsModuleOf } from "@/modules/settings-modules/fields-model";
import { LISTED_MODULES, type ModuleSummary } from "@/modules/settings-modules/port";
import { SettingsModulesScreen } from "@/modules/settings-modules/settings-modules-screen";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ModulesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const snapshot = await getAccessSnapshot(ctx);
  const everything = permissionAllows(snapshot, { admin: "moduleCustomization" });
  if (!configuresAny(snapshot) && !permissionAllows(snapshot, { admin: "createTeamModule" }))
    notFound();
  // Of the team modules everybody sees only the ones they administer.
  const made = (await getMadeModules(ctx).list()).filter(({ apiName }) =>
    configures(snapshot, apiName),
  );
  const spaces = new Map(
    (await getTeamspaces().mine(ctx)).spaces.map(({ id, name }) => [id, name]),
  );
  const profiles = made.length ? await profileChoices(ctx) : [];
  const port = fixtureCustomizationPort();
  const { module: allowed } = (await getCustomizationService(ctx).prepare()).capabilities("Leads");
  const editable = (
    apiName: string,
    label: string,
    module: string,
    team = false,
  ): ModuleSummary => ({
    apiName,
    label,
    lastModifiedAt: port.auditEntries(ctx.orgId, module).at(-1)?.timestamp ?? null,
    ...(allowed || team ? { editor: { module, revision: port.revision(ctx.orgId, module) } } : {}),
  });
  const modules = [
    ...(everything ? LISTED_MODULES : []).flatMap((label): ModuleSummary[] => {
      const module = settingsModuleOf(label);
      if (!module) return [{ apiName: label, label, lastModifiedAt: null }];
      if (!configures(snapshot, module)) return [];
      return [editable(listedApiName(label), label, module)];
    }),
    ...made.map(({ apiName, plural, hidden, team }) => ({
      ...editable(apiName, plural, apiName, team),
      made: {
        hidden,
        ...(team
          ? {
              team: {
                teamspace: spaces.get(snapshot.teamModules?.get(apiName)?.teamspaceId ?? "") ?? "",
              },
            }
          : {}),
        profiles: profiles.filter((profile) => profile.opens(apiName)).map(({ name }) => name),
      },
    })),
  ];
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsModulesScreen orgSlug={orgSlug} modules={modules} />
    </>
  );
}
