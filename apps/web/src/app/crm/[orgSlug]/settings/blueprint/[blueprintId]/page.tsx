import type { AutomationModule } from "@crm/core/automation";
import { widgetChoices } from "@crm/core/client-code";
import { isAppError } from "@crm/core/errors";
import { enabledKiosks } from "@crm/core/kiosks";
import { offeredField } from "@crm/core/records/field-dependencies";
import { PIPELINE_FIELD } from "@crm/core/records/pipelines";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getBlueprintSetup } from "@/lib/blueprints";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { loadChoices } from "@/modules/automation-rules/load";
import { BlueprintEditor } from "@/modules/blueprints/blueprint-editor";

export const generateMetadata = titleMetadata("shell.settings");

export default async function BlueprintPage({
  params,
}: {
  params: Promise<{ orgSlug: string; blueprintId: string }>;
}) {
  const { orgSlug, blueprintId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "manageAutomation");
  const blueprint = await getBlueprintSetup()
    .get(ctx, blueprintId)
    .catch((error: unknown) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  await requireOwnModule(ctx, blueprint.module);
  const [choices, kiosks, widgets, { fieldDependencies }, t] = await Promise.all([
    loadChoices(ctx, blueprint.module as AutomationModule),
    enabledKiosks(ctx),
    widgetChoices(ctx, "blueprint"),
    getRecordService(ctx).getModule(blueprint.module as AutomationModule),
    getUiTranslations(),
  ]);
  // The states are the stages of its pipeline.
  const ofPipeline = (pipeline: string) =>
    choices.fields.map((field) =>
      field.apiName === blueprint.field
        ? offeredField(fieldDependencies, field, { [PIPELINE_FIELD]: pipeline })
        : field,
    );
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <BlueprintEditor
        key={blueprint.id}
        orgSlug={orgSlug}
        blueprint={blueprint}
        choices={
          blueprint.pipeline === undefined
            ? choices
            : { ...choices, fields: ofPipeline(blueprint.pipeline) }
        }
        kiosks={kiosks}
        widgets={widgets}
      />
    </>
  );
}
