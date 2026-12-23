import type { AutomationModule } from "@crm/core/automation";
import { NotFoundError } from "@crm/core/errors";
import { enabledKiosks } from "@crm/core/kiosks";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getBlueprintSetup } from "@/lib/blueprints";
import { titleMetadata } from "@/lib/page-language";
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
      if (error instanceof NotFoundError) notFound();
      throw error;
    });
  const [choices, kiosks, t] = await Promise.all([
    loadChoices(ctx, blueprint.module as AutomationModule),
    enabledKiosks(ctx),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <BlueprintEditor
        key={blueprint.id}
        orgSlug={orgSlug}
        blueprint={blueprint}
        choices={choices}
        kiosks={kiosks}
      />
    </>
  );
}
