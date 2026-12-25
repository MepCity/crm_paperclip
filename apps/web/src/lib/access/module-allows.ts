import type { ClientPermissions } from "@crm/core/access";
import { closesModule } from "@crm/core/apps/model";
import { isMadeModule } from "@crm/core/records/made-modules";

export type ModuleFlag = keyof ClientPermissions["modules"][string];

/** Whether the module belongs to an app that the organization did not install (ADR 0059). */
export const isShutModule = (
  permissions: ClientPermissions | null | undefined,
  module: string,
): boolean => closesModule(new Set(permissions?.closedApps), module);

/**
 * Whether the person may do this in a module. Without a payload, or for a module it does not list,
 * yes; only a made module is left out because the person must not know of it (ADR 0046), and one
 * of an app because it is not installed.
 */
export function moduleAllows(
  permissions: ClientPermissions | null | undefined,
  module: string,
  flag: ModuleFlag,
): boolean {
  if (!permissions) return true;
  if (module === "Notes") {
    if (isShutModule(permissions, module)) return false;
    const notes = permissions.features?.notes;
    if (!notes) return true;
    return flag in notes ? Boolean(notes[flag as keyof typeof notes]) : true;
  }
  const entry = permissions.modules[module];
  return entry ? entry[flag] : !isMadeModule(module) && !isShutModule(permissions, module);
}
