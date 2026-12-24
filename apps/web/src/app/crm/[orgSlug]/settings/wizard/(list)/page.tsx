import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ofOpenModules } from "@/lib/access/own-module";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { getAutomationRules } from "@/lib/automation";
import { titleMetadata } from "@/lib/page-language";
import { loadUsers } from "@/modules/automation-rules/load";
import { WizardList } from "@/modules/wizards/wizard-list";
import { getWizards } from "@/server/wizards";

export const generateMetadata = titleMetadata("shell.settings");

export default async function WizardsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const [wizards, profiles, defaults, runs, users, t] = await Promise.all([
    ofOpenModules(ctx, getWizards().list(ctx)),
    getWizards().profiles(ctx),
    getWizards().defaults(ctx),
    getAutomationRules().wizardRuns(ctx),
    loadUsers(ctx),
    getUiTranslations(),
  ]);
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <WizardList
        orgSlug={orgSlug}
        wizards={wizards}
        profiles={profiles}
        defaults={defaults}
        runs={runs}
        users={users}
      />
    </>
  );
}
