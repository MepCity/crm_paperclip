import { getOrganizationTimeZone, getPersonalSettings, listMailSignatures } from "@crm/core";
import { getOwnAccessNames } from "@crm/core/access";
import { PageTitle } from "@/components/shell/page-title";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext, requireUser } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { SettingsPersonalScreen } from "@/modules/settings-personal/settings-personal-screen";
import { canManageAccess } from "@/server/access/page-gate";

import {
  deleteSignatureAction,
  savePersonalFormatAction,
  savePersonalProfileAction,
  saveSignatureAction,
} from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function PersonalSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const user = await requireUser(`/crm/${orgSlug}/settings/personal-settings`);
  const [access, settings, organizationFormat, managesAccess, signatures] = await Promise.all([
    getOwnAccessNames(ctx),
    getPersonalSettings(ctx),
    getOrganizationTimeZone(ctx.orgId).then((zone) => loadOrganizationFormat(zone)),
    canManageAccess(orgSlug),
    listMailSignatures(ctx.userId),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsPersonalScreen
        user={{ name: user.name, email: user.email, organization: ctx.orgName, ...access }}
        settings={settings}
        signatures={signatures}
        organizationFormat={organizationFormat}
        actions={{
          saveFormat: savePersonalFormatAction.bind(null, orgSlug),
          saveProfile: savePersonalProfileAction.bind(null, orgSlug),
          signatures: {
            save: saveSignatureAction.bind(null, orgSlug),
            remove: deleteSignatureAction.bind(null, orgSlug),
          },
        }}
        {...(managesAccess
          ? {
              roleHref: `/crm/${orgSlug}/settings/roles`,
              organizationHref: `/crm/${orgSlug}/settings/company-details`,
            }
          : {})}
      />
    </>
  );
}
