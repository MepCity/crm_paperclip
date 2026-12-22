import { getOrganizationTimeZone, getUserTimeZone } from "@crm/core";
import { getOwnAccessNames } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext, requireUser } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsPersonalScreen } from "@/modules/settings-personal/settings-personal-screen";

import { savePersonalTimeZoneAction } from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function PersonalSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const access = await getOwnAccessNames(ctx);
  const user = await requireUser(`/crm/${orgSlug}/settings/personal-settings`);
  const [organizationZone, personalZone] = await Promise.all([
    getOrganizationTimeZone(ctx.orgId),
    getUserTimeZone(ctx.userId),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsPersonalScreen
        user={{ name: user.name, email: user.email, organization: ctx.orgName, ...access }}
        timeZone={{ organization: organizationZone, personal: personalZone }}
        onSaveTimeZone={savePersonalTimeZoneAction.bind(null, orgSlug)}
      />
    </>
  );
}
