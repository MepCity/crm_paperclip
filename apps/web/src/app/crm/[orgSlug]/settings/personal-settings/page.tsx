import {
  getOrganizationTimeZone,
  getPersonalSettings,
  listMailSignatures,
  type OrgContext,
  organizationOwner,
} from "@crm/core";
import { getAccessSnapshot, getOwnAccessNames } from "@crm/core/access";
import { listConnections } from "@crm/core/mcp";
import { PageTitle } from "@/components/shell/page-title";
import { permissionAllows } from "@/lib/access/route-permission";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext, requireUser } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getTeamspaces } from "@/lib/teamspaces";
import { loadUsers } from "@/modules/automation-rules/load";
import { savePreferredTeam } from "@/modules/deal-teams/actions";
import { PreferredTeam } from "@/modules/deal-teams/preferred-team";
import { ConnectedClients } from "@/modules/mcp/connected-clients";
import { SettingsPersonalScreen } from "@/modules/settings-personal/settings-personal-screen";
import { canManageAccess } from "@/server/access/page-gate";

import {
  deleteSignatureAction,
  savePersonalFormatAction,
  savePersonalNamesAction,
  savePersonalProfileAction,
  saveSignatureAction,
} from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

/** The editor of the caller's own team; nothing while the organization does not use them. */
async function preferredTeam(ctx: OrgContext, orgSlug: string) {
  const teams = getRecordService(ctx).dealTeams;
  const setup = await teams?.setup();
  if (!teams || !setup?.preferred || !setup.manages) return undefined;
  const [members, users] = await Promise.all([teams.preferredTeam(), loadUsers(ctx)]);
  return (
    <PreferredTeam
      key={JSON.stringify(members)}
      members={members}
      roles={setup.roles}
      people={users.filter(({ id }) => id !== ctx.userId)}
      save={savePreferredTeam.bind(null, orgSlug)}
    />
  );
}

export default async function PersonalSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const user = await requireUser(`/crm/${orgSlug}/settings/personal-settings`);
  const [
    access,
    settings,
    organizationFormat,
    managesAccess,
    signatures,
    team,
    owner,
    allowed,
    { spaces },
    connections,
  ] = await Promise.all([
    getOwnAccessNames(ctx),
    getPersonalSettings(ctx),
    getOrganizationTimeZone(ctx.orgId).then((zone) => loadOrganizationFormat(zone)),
    canManageAccess(orgSlug),
    listMailSignatures(ctx.userId),
    preferredTeam(ctx, orgSlug),
    organizationOwner(ctx.orgId).then((id) => id === ctx.userId),
    getAccessSnapshot(ctx),
    getTeamspaces().mine(ctx),
    listConnections(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <SettingsPersonalScreen
        user={{ name: user.name, email: user.email, organization: ctx.orgName, owner, ...access }}
        settings={settings}
        teamspaces={spaces.map(({ id, name }) => ({ id, name }))}
        {...(permissionAllows(allowed, { admin: "emailSettings" }) ? {} : { signatures })}
        preferredTeam={team}
        connectedClients={
          (connections.length > 0 ||
            Object.values(allowed.permissions.features.mcp).some(Boolean)) && (
            <ConnectedClients orgSlug={orgSlug} connections={connections} />
          )
        }
        organizationFormat={organizationFormat}
        actions={{
          saveFormat: savePersonalFormatAction.bind(null, orgSlug),
          saveNames: savePersonalNamesAction.bind(null, orgSlug),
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
              groupsHref: `/crm/${orgSlug}/settings/groups`,
            }
          : {})}
      />
    </>
  );
}
