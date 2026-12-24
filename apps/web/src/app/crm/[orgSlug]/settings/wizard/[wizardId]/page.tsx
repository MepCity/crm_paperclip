import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireOwnModule } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { loadWizardChoices } from "@/modules/wizards/load";
import { WizardBuilder } from "@/modules/wizards/wizard-builder";
import { getWizards } from "@/server/wizards";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WizardPage({
  params,
}: {
  params: Promise<{ orgSlug: string; wizardId: string }>;
}) {
  const { orgSlug, wizardId } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const wizard = await getWizards()
    .get(ctx, wizardId)
    .catch((error: unknown) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  await requireOwnModule(ctx, wizard.module);
  const [choices, t] = await Promise.all([
    loadWizardChoices(ctx, wizard.module),
    getUiTranslations(),
  ]);
  const { name, module, layoutId, profiles, definition } = wizard;
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <WizardBuilder
          key={wizard.id}
          orgSlug={orgSlug}
          wizard={wizard}
          draft={{ name, module, layoutId, profiles, definition }}
          choices={choices}
        />
      </ApiProvider>
    </>
  );
}
