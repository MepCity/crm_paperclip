import { userNameMap } from "@crm/core";
import { getAccessSnapshot, getHierarchyPreference } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { HierarchyScreen } from "@/modules/settings-company/hierarchy-screen";
import { previewHierarchyAction, saveHierarchyAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function HierarchyPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const org = await requireSettingsOrg(orgSlug, "userManagement");
  const [preference, names, access] = await Promise.all([
    getHierarchyPreference(org),
    userNameMap(org),
    getAccessSnapshot(org),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <HierarchyScreen
        orgSlug={orgSlug}
        preference={{
          ...preference,
          updatedBy: preference.updatedBy && (names.get(preference.updatedBy) ?? null),
        }}
        administrator={access.profileKind === "administrator"}
        onPreview={previewHierarchyAction.bind(null, orgSlug)}
        onSave={saveHierarchyAction.bind(null, orgSlug)}
      />
    </>
  );
}
