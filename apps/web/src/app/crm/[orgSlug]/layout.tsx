import { listOrganizationsForUser } from "@crm/core";
import {
  catalogueNameOf,
  getAccessSnapshot,
  isCatalogueModule,
  toClientPermissions,
} from "@crm/core/access";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { PermissionRefresh } from "@/components/shell/permission-refresh";
import { ModuleNamesProvider } from "@/i18n/client-provider";
import { renamedModules } from "@/i18n/module-names";
import { requestLanguage } from "@/i18n/request";
import { PermissionsProvider } from "@/lib/access";
import { FormatProvider } from "@/lib/format-context";
import { loadUserFormat } from "@/lib/format-settings";
import { PreferenceProvider } from "@/lib/preferences";
import { requireOrgContext, requireUser } from "@/lib/session";
import { getModuleScreens } from "@/modules/registry";
import { shownTranslations } from "@/server/translations/names";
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
  const organizations = await listOrganizationsForUser(user.id);
  const format = await loadUserFormat(org);
  const modules = fixtureCustomizationPort();
  await modules.open(org.orgId);
  const names = renamedModules(modules.moduleNames(org.orgId));
  const translations = await shownTranslations(org, await requestLanguage());
  // ADR 0017 §8: one payload per navigation, built from the cached access snapshot.
  const snapshot = await getAccessSnapshot(org);
  const permissions = toClientPermissions(
    snapshot,
    getModuleScreens()
      .map((screen) => screen.apiName)
      .filter((name) => isCatalogueModule(catalogueNameOf(name))),
  );
  // Bind the invite action to the current org slug for client-side use in the chat panel.
  const boundInviteAction = createInvitationAction.bind(null, orgSlug);
  // `admin.userManagement` (ADR 0017 §7.3) may invite people.
  const canInvite =
    snapshot.profileKind === "administrator" || snapshot.permissions.admin.userManagement;
  const feedsFeature = snapshot.permissions.features.feeds;
  const admin = snapshot.profileKind === "administrator";
  return (
    <PermissionsProvider permissions={permissions}>
      <PermissionRefresh />
      <FormatProvider format={format}>
        <ModuleNamesProvider names={names} translations={translations}>
          <AppShell
            orgSlug={orgSlug}
            organizations={organizations.map((o) => ({ name: o.name, slug: o.slug }))}
            user={{ id: user.id, name: user.name, email: user.email }}
            inviteAction={boundInviteAction}
            canInvite={canInvite}
            feedsAccess={{ view: admin || feedsFeature.view, post: admin || feedsFeature.post }}
          >
            <PreferenceProvider orgSlug={orgSlug} userId={user.id}>
              {children}
            </PreferenceProvider>
          </AppShell>
        </ModuleNamesProvider>
      </FormatProvider>
    </PermissionsProvider>
  );
}
