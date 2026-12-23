import { profileChoices } from "@crm/core/access";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getCustomizationService } from "@/lib/customization";
import { getMadeModules } from "@/lib/made-modules";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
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
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const made = await getMadeModules(ctx).list();
  const profiles = made.length ? await profileChoices(ctx) : [];
  const port = fixtureCustomizationPort();
  const { module: allowed } = (await getCustomizationService(ctx).prepare()).capabilities("Leads");
  const editable = (apiName: string, label: string, module: string): ModuleSummary => ({
    apiName,
    label,
    lastModifiedAt: port.auditEntries(ctx.orgId, module).at(-1)?.timestamp ?? null,
    ...(allowed ? { editor: { module, revision: port.revision(ctx.orgId, module) } } : {}),
  });
  const modules = [
    ...LISTED_MODULES.map((label): ModuleSummary => {
      const module = settingsModuleOf(label);
      return module
        ? editable(listedApiName(label), label, module)
        : { apiName: label, label, lastModifiedAt: null };
    }),
    ...made.map(({ apiName, plural, hidden }) => ({
      ...editable(apiName, plural, apiName),
      made: {
        hidden,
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
