import { listOrganizationsForUser } from "@crm/core";
import {
  can,
  catalogueNameOf,
  getAccessSnapshot,
  isCatalogueModule,
  isClosedTeamModule,
  permittedAccess,
  toClientPermissions,
} from "@crm/core/access";
import { motivatorEnabled } from "@crm/core/motivator";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { isMadeModule } from "@crm/core/records/made-modules";
import { enterableSandboxes, sandboxWayOut } from "@crm/core/sandbox";
import { idleLimit } from "@crm/core/security";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { DisplaySeed } from "@/components/display/display-provider";
import {
  RECORD_DETAIL_RAIL_VISIBLE_KEY,
  RECORD_RAIL_COOKIE,
} from "@/components/records/detail/record-detail-rail";
import { AppShell } from "@/components/shell/app-shell";
import { IdleSignOut } from "@/components/shell/idle-sign-out";
import { PermissionRefresh } from "@/components/shell/permission-refresh";
import { translator } from "@/i18n/catalogs";
import { ModuleNamesProvider } from "@/i18n/client-provider";
import { renamedModules } from "@/i18n/module-names";
import { shownModuleNames } from "@/i18n/name-translations";
import { requestLanguage } from "@/i18n/request";
import { PermissionsProvider } from "@/lib/access";
import { FormatProvider } from "@/lib/format-context";
import { loadUserFormat } from "@/lib/format-settings";
import { getMadeModules } from "@/lib/made-modules";
import { MadeModulesProvider } from "@/lib/made-modules-context";
import { PreferenceProvider } from "@/lib/preferences";
import { requireOrgContext, requireUser } from "@/lib/session";
import { getTeamspaces } from "@/lib/teamspaces";
import { getUiComponents } from "@/lib/ui-components";
import { getWebTabs } from "@/lib/web-tabs";
import { RememberListCanvas } from "@/modules/canvas/list/remember-choice";
import { getModuleEntries } from "@/modules/directory";
import { TeamspacesProvider } from "@/modules/teamspaces/context";
import { ComponentWindow } from "@/modules/ui-builder/open-component";
import { WebTabsProvider } from "@/modules/web-tabs/links-context";
import { incentives } from "@/server/incentives";
import { pageDisplaySettings } from "@/server/personal-settings/display";
import { readableTranslations, shownTranslations } from "@/server/translations/names";
import { createInvitationAction } from "./settings/members/actions";

export default async function OrganizationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await requireOrgContext(orgSlug);
  const user = await requireUser(`/crm/${orgSlug}`);
  const idleMinutes = await idleLimit(user.id);
  const organizations = await listOrganizationsForUser(user.id);
  const t = translator(await requestLanguage());
  // The one the person is in, or the ones that can be entered from here.
  const sandboxes = org.sandboxOf
    ? [{ name: org.orgName, slug: org.orgSlug }]
    : await enterableSandboxes(org);
  const wayOut = await sandboxWayOut(org);
  const format = await loadUserFormat(org);
  // Loads the organization, and finishes what a crash left of a module being made or deleted.
  const allMade = await getMadeModules(org).list();
  // ADR 0017 §8: one payload per navigation, built from the cached access snapshot.
  const snapshot = await getAccessSnapshot(org);
  const permissions = toClientPermissions(snapshot, [
    ...getModuleEntries()
      .map((screen) => screen.apiName)
      .filter((name) => isCatalogueModule(catalogueNameOf(name))),
    ...allMade.map((module) => module.apiName),
  ]);
  // Whoever may not open a module is not told its name either; who sets up modules or rights
  // knows them all, except the team modules of others.
  const made = allMade.filter(
    ({ apiName }) =>
      !isClosedTeamModule(snapshot, apiName) &&
      (permissions.admin.moduleCustomization ||
        permissions.admin.userManagement ||
        permissions.modules[apiName]?.view),
  );
  const lookups = fixtureCustomizationPort()
    .customLookups(org.orgId)
    .filter(
      ({ module, field }) =>
        can(snapshot, catalogueNameOf(module), "view") &&
        permittedAccess(snapshot, catalogueNameOf(module), field) !== "hidden",
    );
  const known = new Set(made.map((module) => module.apiName));
  const names = renamedModules(
    [...fixtureCustomizationPort().moduleNames(org.orgId)].filter(
      ([module]) => !isMadeModule(module) || known.has(module),
    ),
  );
  const webTabs = [
    ...(await getWebTabs().links(org)),
    // Components placed in the menu stand among the web tabs.
    ...(await getUiComponents().tabs(org)),
  ];
  const teamspaces = await getTeamspaces().mine(org);
  const translations = readableTranslations(
    await shownTranslations(org, await requestLanguage()),
    snapshot,
    known,
  );
  const shown = shownModuleNames(names, translations);
  // Bind the invite action to the current org slug for client-side use in the chat panel.
  const boundInviteAction = createInvitationAction.bind(null, orgSlug);
  // `admin.userManagement` (ADR 0017 §7.3) may invite people.
  const canInvite =
    snapshot.profileKind === "administrator" || snapshot.permissions.admin.userManagement;
  const feedsFeature = snapshot.permissions.features.feeds;
  const admin = snapshot.profileKind === "administrator";
  const railHidden = (await cookies()).get(RECORD_RAIL_COOKIE)?.value === user.id;
  return (
    <PermissionsProvider permissions={permissions}>
      <PermissionRefresh />
      <DisplaySeed userId={user.id} settings={await pageDisplaySettings(user.id)} />
      {idleMinutes ? <IdleSignOut minutes={idleMinutes} /> : null}
      <FormatProvider format={format}>
        <ModuleNamesProvider names={names} translations={translations}>
          <MadeModulesProvider
            modules={made.map((module) => ({ ...module, ...shown?.[module.apiName] }))}
            lookups={lookups}
          >
            <WebTabsProvider tabs={webTabs}>
              <TeamspacesProvider value={teamspaces}>
                <AppShell
                  orgSlug={orgSlug}
                  organizations={[
                    ...organizations.map((o) => ({ name: o.name, slug: o.slug })),
                    ...sandboxes.map(({ name, slug }) => ({
                      name: t("dataAdmin.sandbox.inSwitcher", { name }),
                      slug,
                    })),
                  ]}
                  sandbox={
                    wayOut && {
                      name: org.orgName,
                      production: wayOut.slug,
                      changeSet: wayOut.changeSet,
                    }
                  }
                  user={{ id: user.id, name: user.name, email: user.email }}
                  inviteAction={boundInviteAction}
                  canInvite={canInvite}
                  motivator={await motivatorEnabled(org)}
                  incentives={await incentives().opens(org)}
                  partnerCommissions={await incentives().opens(org, "partners")}
                  feedsAccess={{
                    view: admin || feedsFeature.view,
                    post: admin || feedsFeature.post,
                  }}
                >
                  <PreferenceProvider
                    orgSlug={orgSlug}
                    userId={user.id}
                    known={{ [RECORD_DETAIL_RAIL_VISIBLE_KEY]: !railHidden }}
                  >
                    <RememberListCanvas orgSlug={orgSlug} />
                    <ComponentWindow>{children}</ComponentWindow>
                  </PreferenceProvider>
                </AppShell>
              </TeamspacesProvider>
            </WebTabsProvider>
          </MadeModulesProvider>
        </ModuleNamesProvider>
      </FormatProvider>
    </PermissionsProvider>
  );
}
