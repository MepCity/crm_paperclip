import type { AccessSnapshot } from "../access/types";
import { APP_PARTS, type AppId } from "./model";

const NOTHING = { view: false, create: false, edit: false, delete: false };

/** What `store.ts` found: the apps that are not installed, and their fields in other modules. */
export interface ClosedApps {
  apps: readonly AppId[];
  fields: readonly (readonly [module: string, names: readonly string[]])[];
}

/**
 * Takes the apps that are not installed out of what a person may do (ADR 0059). Everything that
 * decides about modules, fields and pages reads the snapshot, so nothing else has to ask.
 */
export function withoutClosedApps(snapshot: AccessSnapshot, closed: ClosedApps): AccessSnapshot {
  if (!closed.apps.length) return snapshot;
  const { permissions } = snapshot;
  const admin = { ...permissions.admin };
  const features = { ...permissions.features };
  for (const app of closed.apps) {
    for (const right of APP_PARTS[app].admin) admin[right] = false;
    for (const feature of APP_PARTS[app].features) features[feature] = NOTHING;
  }
  const withheld = new Map(snapshot.withheld);
  for (const [module, names] of closed.fields)
    withheld.set(module, new Set([...(withheld.get(module) ?? []), ...names]));
  return {
    ...snapshot,
    closedApps: new Set(closed.apps),
    permissions: { ...permissions, features, admin },
    ...(withheld.size ? { withheld } : {}),
  };
}
