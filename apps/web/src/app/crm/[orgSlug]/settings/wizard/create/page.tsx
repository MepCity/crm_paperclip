import { isWizardModule, WIZARD_LIMITS, wizardFromSections } from "@crm/core/wizards/model";
import { redirect } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { english, type MessageKey } from "@/i18n/catalogs";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { ApiProvider } from "@/lib/api/client/provider";
import { titleMetadata } from "@/lib/page-language";
import { loadWizardChoices } from "@/modules/wizards/load";
import { WizardBuilder } from "@/modules/wizards/wizard-builder";

export const generateMetadata = titleMetadata("shell.settings");

/** The builder of a wizard that is not stored yet; the address carries what the dialog asked. */
export default async function CreateWizardPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const query = await searchParams;
  const { module, name, type } = query;
  if (typeof module !== "string" || !isWizardModule(module) || typeof name !== "string")
    redirect(`/crm/${orgSlug}/settings/wizard`);
  const [choices, t] = await Promise.all([loadWizardChoices(ctx, module), getUiTranslations()]);
  // A section that the organization named keeps its name; the built-in ones have translations.
  const sectionTitle = (title: string) =>
    Object.hasOwn(english.metadata.sections, title)
      ? t(`metadata.sections.${title}` as MessageKey)
      : title;
  const some = [query.section ?? []].flat();
  const definition =
    type === "layout"
      ? wizardFromSections(
          choices.form.sections
            .filter((section) => !some.length || some.includes(section.title))
            .map((section) => ({
              ...section,
              title: sectionTitle(section.title),
            })),
          {
            next: t("wizards.next"),
            save: t("common.actions.save"),
            screen: (number) => t("wizards.screenNumber", { number }),
          },
        )
      : { home: "", screens: [] };
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <ApiProvider orgSlug={orgSlug}>
        <WizardBuilder
          orgSlug={orgSlug}
          wizard={null}
          draft={{
            name: name.slice(0, WIZARD_LIMITS.name),
            module,
            layoutId: choices.form.layoutId,
            profiles: [],
            definition,
          }}
          choices={choices}
        />
      </ApiProvider>
    </>
  );
}
