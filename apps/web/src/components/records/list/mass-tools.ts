import type { ModuleApiName } from "@crm/core/records";
import type { ClientPermissions } from "@/lib/access/permissions";
import { type ListMenuId, listMenuOf } from "./list-menu";

/** The mass actions that search for their records on a page of their own, by the address's type. */
export const MASS_TOOLS = {
  mass_transfer: "mass-transfer",
  mass_delete: "mass-delete",
  mass_update: "mass-update",
  mass_convert: "mass-convert",
} as const satisfies Record<string, ListMenuId>;
export type MassTool = keyof typeof MASS_TOOLS;

export const isMassTool = (type: unknown): type is MassTool =>
  typeof type === "string" && Object.hasOwn(MASS_TOOLS, type);
export const massToolOf = (menuId: string): MassTool | undefined =>
  (Object.keys(MASS_TOOLS) as MassTool[]).find((type) => MASS_TOOLS[type] === menuId);

/** Whether the module has the action and the profile allows it; without flags nothing is gated. */
export function massToolAllowed(
  type: MassTool,
  module: ModuleApiName,
  flags: ClientPermissions["modules"][string] | undefined,
): boolean {
  if (!listMenuOf(module).includes(MASS_TOOLS[type])) return false;
  if (!flags) return true;
  if (type === "mass_update") return flags.massUpdate;
  if (type === "mass_delete") return flags.massDelete && flags.delete;
  return type === "mass_transfer" ? flags.changeOwner : flags.convert;
}
