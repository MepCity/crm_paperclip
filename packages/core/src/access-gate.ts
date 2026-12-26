import type { AccessSnapshot } from "./access/types";
import { closesModule, closesRight, isAppRight } from "./apps/model";
import type { OrgContext } from "./tenancy/types";

/** Boolean administrator keys of a profile (`admin.*`, ADR 0017 §3). */
export type AdminPermissionKey =
  | "userManagement"
  | "moduleCustomization"
  | "manageCurrencies"
  | "customizeHome"
  | "manageAutomation"
  | "manageTemplates"
  | "emailSettings"
  | "dataManagement"
  | "manageWebforms"
  | "manageCalendarBooking"
  | "manageJourneys"
  | "manageIntegrations"
  | "managePortals"
  | "manageCompliance"
  | "manageMotivator"
  | "manageTeamspace"
  | "managePartners"
  | "manageIncentives"
  | "manageAbm"
  | "createTeamModule"
  | "manageSandbox";

export type AccessLoader = (ctx: OrgContext) => Promise<AccessSnapshot>;

/**
 * Profile gate for administrator-level services (ADR 0017 §7.3). The membership role is kept
 * in sync with the Administrator profile, so `admin` passes without a lookup; any other member
 * passes only when `load` resolves a profile that grants `key`. Without a loader it fails closed.
 * A right of an app that is not installed is nobody's (ADR 0059), so that one is always looked up.
 */
export async function adminPermitted(
  ctx: OrgContext,
  key: AdminPermissionKey,
  load?: AccessLoader,
): Promise<boolean> {
  if (ctx.role === "admin" && !isAppRight(key)) return true;
  if (!load) return false;
  const snapshot = await load(ctx);
  if (closesRight(snapshot.closedApps, key)) return false;
  return snapshot.profileKind === "administrator" || snapshot.permissions.admin[key] === true;
}

/**
 * Whether the person may change how a module works. In a team module its own administrators do,
 * whatever their profile in the organization allows (ADR 0046).
 */
export function configures(
  snapshot: AccessSnapshot,
  module: string,
  key: AdminPermissionKey = "moduleCustomization",
): boolean {
  if (closesModule(snapshot.closedApps, module)) return false;
  if (snapshot.profileKind === "administrator") return true;
  const team = snapshot.teamModules?.get(module);
  return team ? team.profile === "administrator" : snapshot.permissions.admin[key] === true;
}

/** Whether there is any module the person may change, so that the settings of modules open. */
export const configuresAny = (snapshot: AccessSnapshot): boolean =>
  snapshot.profileKind === "administrator" ||
  snapshot.permissions.admin.moduleCustomization ||
  [...(snapshot.teamModules?.values() ?? [])].some(({ profile }) => profile === "administrator");
