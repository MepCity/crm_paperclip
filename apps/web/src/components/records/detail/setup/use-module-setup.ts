"use client";

import { isAutomationModule } from "@crm/core/automation/model";
import type { ScriptPage } from "@crm/core/client-code/model";
import { isMadeModule } from "@crm/core/records/made-modules";
import { configuresModule, usePermissions } from "@/lib/access";
import { isAllowedSettingsModule } from "@/modules/settings-modules/fields-model";

/**
 * Addresses of the settings pages about a module, for the pages that lead there; null without the
 * right to use them or when the module has none.
 */
export function useModuleSetup(orgSlug: string, module: string) {
  const permissions = usePermissions();
  const settings = `/crm/${encodeURIComponent(orgSlug)}/settings`;
  const ofModule = encodeURIComponent(module);
  const hasSettings = isMadeModule(module) || isAllowedSettingsModule(module);
  const customizes = configuresModule(permissions, module) && hasSettings;
  // Designs and kiosks belong to whoever customizes the organization, also in a team module.
  const customizesAll = (permissions?.admin.moduleCustomization ?? true) && hasSettings;
  // Browser code runs for everybody, so only administrators may write it.
  const scripts = permissions ? permissions.profile.kind === "administrator" : true;
  return {
    settings,
    customizes,
    customizesAll,
    layouts: customizes ? `${settings}/modules/${ofModule}/layouts?edit=1` : null,
    newDesign: (kind: "detail" | "form") =>
      customizesAll ? `${settings}/canvas/new?kind=${kind}&module=${ofModule}` : null,
    newScript: (page: ScriptPage) =>
      scripts && isAutomationModule(module)
        ? `${settings}/client-script?create=1&module=${ofModule}&page=${page}`
        : null,
  };
}
