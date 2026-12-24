import { getHierarchyPreference } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { Alert } from "@/components/ui/alert";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { RolesScreen } from "@/modules/settings-access/roles-screen";
import { TabbedSettingsPage } from "@/modules/settings-access/settings-tabs";
import { AccessPage } from "@/server/access/page-gate";

export const generateMetadata = titleMetadata("shell.settings");

export default async function RolesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const org = await requireOrgContext(orgSlug);
  // Whoever may not manage users gets the refusal of the page below.
  const hierarchy = await getHierarchyPreference(org).catch(() => null);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessPage orgSlug={orgSlug}>
        <TabbedSettingsPage set="roles" orgSlug={orgSlug}>
          {hierarchy?.kind === "reporting" && (
            <div className="mb-4">
              <Alert variant="info">{t("access.roles.reporting")}</Alert>
            </div>
          )}
          <RolesScreen orgSlug={orgSlug} orgName={org.orgName} />
        </TabbedSettingsPage>
      </AccessPage>
    </>
  );
}
