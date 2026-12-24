import type { ClientPermissions } from "@crm/core/access";
import { isMadeModule } from "@crm/core/records/made-modules";

export type ModuleFlag = keyof ClientPermissions["modules"][string];

/**
 * Whether the person may do this in a module. Without a payload, or for a module it does not list,
 * yes; only a made module is left out because the person must not know of it (ADR 0046).
 */
export function moduleAllows(
  permissions: ClientPermissions | null | undefined,
  module: string,
  flag: ModuleFlag,
): boolean {
  if (!permissions) return true;
  const entry = permissions.modules[module];
  return entry ? entry[flag] : !isMadeModule(module);
}
