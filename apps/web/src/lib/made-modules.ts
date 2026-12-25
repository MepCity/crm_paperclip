import type { OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import {
  assertModuleNamesFree,
  MadeModuleService,
  madeStepsInDatabase,
} from "@crm/core/records/made";
import type { ShownNames } from "@crm/core/records/made-modules";
import { english, turkish } from "@/i18n/catalogs";

/** Entries of the menu that are no record modules; a module with their name would hide them. */
const MENU_ENTRIES = [
  "home",
  "workqueue",
  "reports",
  "analytics",
  "documents",
  "feeds",
  "forecasts",
  "visits",
  "social",
  "my-jobs",
  "calendar",
  "my-requests",
] as const;

/** The built-in modules under every name the interface shows them with, in both languages. */
export const builtInNames: ShownNames = new Map<string, readonly string[]>([
  ...Object.keys(english.metadata.modules)
    // Meetings are stored as events; the other name of the same module would clash with it.
    .filter((module) => module !== "Meetings")
    .map((module) => {
      const key = module as keyof typeof english.metadata.modules;
      const names = [english.metadata, turkish.metadata].flatMap(({ modules }) =>
        Object.values(modules[key]),
      );
      return [module, names] as const;
    }),
  ...MENU_ENTRIES.map((key) => [key, [english.shell[key], turkish.shell[key]]] as const),
]);

export const getMadeModules = (ctx: OrgContext): MadeModuleService =>
  new MadeModuleService(ctx, {
    steps: madeStepsInDatabase,
    access: getAccessSnapshot,
    builtInNames,
  });

/** The name check of a rename, for the commit that makes it. */
export const moduleNameGuard =
  (orgId: string) =>
  (module: string, names: { singular: string; plural: string }): void =>
    assertModuleNamesFree(orgId, names, builtInNames, module);
