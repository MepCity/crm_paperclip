import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { getBlueprintSetup } from "@/lib/blueprints";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { loadChoices } from "@/modules/automation-rules/load";
import { BlueprintList } from "@/modules/blueprints/blueprint-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function BlueprintsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const [blueprints, usage, runs, choices, t] = await Promise.all([
    ofOpenModules(ctx, getBlueprintSetup().list(ctx)),
    getBlueprintSetup().usage(ctx),
    getAutomationRules().blueprintRuns(ctx),
    loadChoices(ctx, "Leads"),
    getUiTranslations(),
  ]);
  const records = getRecordService(ctx);
  const modules = new Map(
    await Promise.all(
      [...new Set(blueprints.map(({ module }) => module))].map(
        async (module) => [module, (await records.getModule(module)).fields] as const,
      ),
    ),
  );
  const fieldLabels = Object.fromEntries(
    blueprints.flatMap(({ id, module, field }) => {
      const label = modules.get(module)?.find(({ apiName }) => apiName === field)?.label;
      return label ? [[id, label]] : [];
    }),
  );
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <BlueprintList
        orgSlug={orgSlug}
        blueprints={blueprints}
        usage={usage}
        runs={runs}
        users={choices.users}
        fieldLabels={fieldLabels}
        choices={choices}
      />
    </>
  );
}
