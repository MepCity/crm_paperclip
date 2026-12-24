import type { ProfilePermissions } from "../access/catalogue";
import { DEAL_REGISTRATIONS, PARTNER_COMPANIES, PARTNER_CONTACTS } from "../records/partners";
import { PROJECT_CHILD_MODULES, PROJECTS } from "../records/projects";

/** Apps with a workspace of their own, in the order of the app menu (ADR 0059). */
export const MENU_APPS = ["abm", "incentives", "prm"] as const;
export type MenuAppId = (typeof MENU_APPS)[number];
/** All that an administrator installs. Projects are installed from their page and stay in the CRM. */
export const APPS = [...MENU_APPS, "projects"] as const;
export type AppId = (typeof APPS)[number];
export const isApp = (value: string): value is AppId => (APPS as readonly string[]).includes(value);

type BooleanRight = {
  [Key in keyof ProfilePermissions["admin"]]: ProfilePermissions["admin"][Key] extends boolean
    ? Key
    : never;
}[keyof ProfilePermissions["admin"]];

interface AppParts {
  modules: readonly string[];
  features: readonly "abm"[];
  admin: readonly BooleanRight[];
}

/**
 * What each app brings, besides its fields in modules of the CRM (`store.ts`). While it is not
 * installed, none of this exists for anybody.
 */
export const APP_PARTS: Readonly<Record<AppId, AppParts>> = {
  abm: {
    modules: [],
    features: ["abm"],
    admin: ["manageAbm"],
  },
  incentives: {
    modules: [],
    features: [],
    admin: ["manageIncentives"],
  },
  prm: {
    modules: [PARTNER_COMPANIES, PARTNER_CONTACTS, DEAL_REGISTRATIONS],
    features: [],
    admin: ["managePartners"],
  },
  projects: {
    modules: [PROJECTS, ...PROJECT_CHILD_MODULES],
    features: [],
    admin: [],
  },
};

type Closed = ReadonlySet<AppId> | undefined;
const closes = (closed: Closed, has: (parts: AppParts) => boolean): boolean =>
  closed !== undefined && [...closed].some((app) => has(APP_PARTS[app]));

export const closesModule = (closed: Closed, module: string): boolean =>
  closes(closed, ({ modules }) => modules.includes(module));
export const closesRight = (closed: Closed, right: string): boolean =>
  closes(closed, ({ admin }) => (admin as readonly string[]).includes(right));
export const closesFeature = (closed: Closed, feature: string): boolean =>
  closes(closed, ({ features }) => (features as readonly string[]).includes(feature));
/** The modules of apps that are not installed. */
export const modulesOfClosed = (closed: Closed): string[] =>
  [...(closed ?? [])].flatMap((app) => APP_PARTS[app].modules);

export const isAppModule = (module: string): boolean => closesModule(new Set(APPS), module);

/** Whether an app decides about this right, so that being an administrator is not enough for it. */
export const isAppRight = (right: string): boolean => closesRight(new Set(APPS), right);

export interface InstalledApp {
  id: AppId;
  installedBy: string;
  installedAt: string;
}
