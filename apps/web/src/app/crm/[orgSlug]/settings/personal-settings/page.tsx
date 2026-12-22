import { getOrganizationTimeZone, getUserTimeZone } from "@crm/core";
import { PageTitle } from "@/components/shell/page-title";
import { requireOrgContext, requireUser } from "@/lib/session";
import { shellPageMetadata, shellPageTitle } from "@/lib/shell-page-title";
import { SettingsPersonalScreen } from "@/modules/settings-personal/settings-personal-screen";

import { savePersonalTimeZoneAction } from "./actions";

export const metadata = shellPageMetadata(shellPageTitle.settings);

export default async function PersonalSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireOrgContext(orgSlug);
  const user = await requireUser(`/crm/${orgSlug}/settings/personal-settings`);
  const [organizationZone, personalZone] = await Promise.all([
    getOrganizationTimeZone(org.orgId),
    getUserTimeZone(org.userId),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsPersonalScreen
        user={{ name: user.name, email: user.email }}
        timeZone={{ organization: organizationZone, personal: personalZone }}
        onSaveTimeZone={savePersonalTimeZoneAction.bind(null, orgSlug)}
      />
    </>
  );
}
