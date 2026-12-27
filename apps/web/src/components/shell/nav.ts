import type { ClientPermissions } from "@crm/core/access";
import { MENU_APPS, type MenuAppId } from "@crm/core/apps/model";
import type { MadeModuleSummary } from "@crm/core/records/made-modules";
import { type Icon, Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { moduleAllows } from "@/lib/access/module-allows";
import { moduleCreatePath, moduleListDefaultPath, moduleTabPath } from "@/lib/crm-paths";
import { shellPageTitle } from "@/lib/shell-page-title";
import { getModuleEntries } from "@/modules/directory";
import { setupCategories } from "@/modules/setup/setup-data";
import type { ModuleScreenDefinition } from "@/modules/types";

/** Pinned-link icon accent tokens from the design system (`tokens.css`). */
export type NavLinkIconAccentToken =
  | "--color-accent-blue"
  | "--color-accent-orange"
  | "--color-accent-purple"
  | "--color-accent-red"
  | "--color-shell-rail-reports";

const navLinkIconAccentClass: Record<NavLinkIconAccentToken, string> = {
  "--color-accent-blue": "text-accent-blue",
  "--color-accent-orange": "text-accent-orange",
  "--color-accent-purple": "text-accent-purple",
  "--color-accent-red": "text-danger",
  "--color-shell-rail-reports": "text-(--color-shell-rail-reports)",
};

export function navLinkIconClassName(
  link: NavLink,
  options: { nested: boolean; active: boolean },
): string {
  const base = "size-(--size-rail-icon) shrink-0";
  if (link.iconAccentToken) {
    return `${base} ${navLinkIconAccentClass[link.iconAccentToken]}`;
  }
  if (options.nested && !options.active) {
    return `${base} text-rail-icon`;
  }
  return base;
}

export interface NavLink {
  id: string;
  label: string;
  icon: Icon;
  href: (orgSlug: string) => string;
  match: "exact" | "prefix";
  /** When set, prefix matching uses this root instead of `href`. */
  activePrefix?: (orgSlug: string) => string;
  /** Extra page roots (with their sub-paths) that also mark the link active, e.g. tab pages. */
  alsoActive?: (orgSlug: string) => readonly string[];
  /** Pinned-link icon accent; label colour rules are unchanged. */
  iconAccentToken?: NavLinkIconAccentToken;
  /** Category of the settings list; set on links to settings pages only. */
  group?: string;
  /** Module API name; the link is hidden when the profile cannot view the module. */
  module?: string;
  /** Feature area with a `view` flag; hidden when the profile cannot view it. */
  feature?: "reports" | "analytics" | "documents" | "forecasts" | "abm";
}

/** Settings links hidden without this administrator permission (ADR 0017 §8). */
const settingsAdminKey: Readonly<Record<string, keyof ClientPermissions["admin"]>> = {
  "company-details": "userManagement",
  "modules-and-fields": "moduleCustomization",
  "data-model": "moduleCustomization",
  "guided-selling": "moduleCustomization",
  wizards: "moduleCustomization",
  pipelines: "moduleCustomization",
  "kiosk-studio": "moduleCustomization",
  canvas: "moduleCustomization",
  "customize-home-page": "customizeHome",
  teamspace: "manageTeamspace",
  "workflow-rules": "manageAutomation",
  actions: "manageAutomation",
  "connected-workflow": "manageAutomation",
  circuits: "manageAutomation",
  "assignment-rules": "manageAutomation",
  "scoring-rules": "manageAutomation",
  blueprint: "manageAutomation",
  "approval-processes": "manageAutomation",
  "review-processes": "manageAutomation",
  templates: "manageTemplates",
  profiles: "userManagement",
  "roles-sharing": "userManagement",
  "territory-management": "userManagement",
  "login-history": "userManagement",
  "audit-log": "userManagement",
  "compliance-settings": "manageCompliance",
  motivator: "manageMotivator",
  "partner-programs": "managePartners",
  "partner-commissions": "managePartners",
  email: "emailSettings",
  webforms: "manageWebforms",
  signals: "manageAutomation",
  portals: "managePortals",
  "google-extensions": "manageIntegrations",
  storage: "dataManagement",
  "admin-tools": "dataManagement",
  sandbox: "manageSandbox",
};

/** Pages that no permission of a profile opens to anybody but administrators. */
const ADMINISTRATOR_PAGES: readonly string[] = [
  "functions",
  "schedules",
  "data-backup",
  "copy-customization",
  "remove-sample-data",
  "variables",
  "ui-builder",
  "queries",
  "connections",
  "apis-sdks",
  "client-script",
  "widgets",
  "segmentation",
  "security-policies",
  "support-access",
  "trusted-domain",
];

/** Whoever may use an MCP server or decides who may; the pages ask the same. */
const isMcpShown = ({ profile, admin, features }: ClientPermissions): boolean =>
  profile.kind === "administrator" ||
  admin.manageMcpServers ||
  Boolean(features.mcp?.getData || features.mcp?.executeActions);

const setsUpTeamModules = ({ admin, teamModules }: ClientPermissions): boolean =>
  admin.createTeamModule ||
  Object.values(teamModules ?? {}).some(({ profile }) => profile === "administrator");

/** Whether a page of the settings home opens for this viewer; its server gate asks the same. */
export function isSettingsPageAllowed(id: string, permissions: ClientPermissions | null): boolean {
  if (!permissions) return true;
  if (ADMINISTRATOR_PAGES.includes(id)) return permissions.profile.kind === "administrator";
  if (id === "ai-agents") return isMcpShown(permissions);
  if (id === "calendar-booking")
    return (
      permissions.admin.manageCalendarBooking ||
      moduleAllows(permissions, "Meetings", "create") ||
      moduleAllows(permissions, "Calls", "create")
    );
  if (id === "cadences") return permissions.features.cadences?.view ?? false;
  if (id === "commandcenter") return permissions.features.journeys?.view ?? false;
  if (id === "product-configurator") return permissions.features.productRules?.view ?? false;
  if (id === "price-rules") return permissions.features.priceRules?.view ?? false;
  if (id === "canvas")
    return permissions.admin.moduleCustomization || permissions.admin.customizeHome;
  if (id === "translations") return permissions.profile.kind === "administrator";
  // Team modules are set up by their own administrators and by whoever makes one.
  if (id === "modules-and-fields" && setsUpTeamModules(permissions)) return true;
  const adminKey = settingsAdminKey[id];
  return !adminKey || permissions.admin[adminKey];
}

/** Hidden, not disabled: a link without permission is not rendered. No payload = everything shown. */
export function isNavLinkAllowed(link: NavLink, permissions: ClientPermissions | null): boolean {
  // Only for somebody who makes requests in a module of another team.
  if (link.id === "my-requests")
    return Object.values(permissions?.teamModules ?? {}).some(
      ({ profile }) => profile === "requester",
    );
  if (!permissions) return true;
  if (link.id === "mcp") return isMcpShown(permissions);
  if (link.group) return isSettingsPageAllowed(link.id, permissions);
  if (link.module && !moduleAllows(permissions, link.module, "view")) return false;
  if (
    link.feature &&
    !permissions.features[link.feature]?.view &&
    (link.feature !== "abm" || !permissions.admin.manageAbm)
  ) {
    return false;
  }
  return true;
}

export interface NavGroup {
  id: string;
  label: string;
  icon: Icon;
  links: readonly NavLink[];
}

export interface NavSection {
  id: string;
  label: string;
  groups: readonly NavGroup[];
  /** Ungrouped top-level rows rendered below the groups (reference: Solutions, Cases). */
  links?: readonly NavLink[];
}

export interface NavConfig {
  links: readonly NavLink[];
  sections: readonly NavSection[];
}

/** The workspace the rail shows: the CRM, or one of the apps installed beside it (ADR 0059). */
export type Workspace = "crm" | MenuAppId;

/**
 * Full reference order of the ungrouped rows (cases.md KL-41–KL-51, solutions.md SL-41–SL-51).
 * A module joins by setting `navigation.group: "flat"` with one of these ids; unlisted ids follow.
 * The organization's own modules come between these and Projects (`useReadyMenu`).
 */
export const flatNavOrder: readonly string[] = [
  "price-books",
  "products",
  "quotes",
  "invoices",
  "sales-orders",
  "solutions",
  "social",
  "forecasts",
  "purchase-orders",
  "vendors",
  "salesinbox",
  "cases",
  "my-jobs",
  "services",
  "appointments",
  "projects",
];

const shellModuleIcons: Readonly<Partial<Record<string, Icon>>> = {
  leads: Icons.targetArrow,
  tasks: Icons.task,
};

function moduleNavLinks(
  group: NonNullable<ModuleScreenDefinition["navigation"]["group"]>,
): NavLink[] {
  return getModuleEntries()
    .filter((definition) => (definition.navigation.group ?? "sales") === group)
    .map((definition) => ({
      id: definition.navigation.id,
      module: definition.apiName,
      label: definition.pluralLabel,
      icon: shellModuleIcons[definition.navigation.id] ?? definition.navigation.icon,
      href: (slug: string) => moduleListDefaultPath(slug, definition.tab),
      activePrefix: (slug: string) => moduleTabPath(slug, definition.tab),
      match: "prefix" as const,
    }));
}

function flatNavLinks(): NavLink[] {
  const rank = (id: string) => {
    const index = flatNavOrder.indexOf(id);
    return index === -1 ? flatNavOrder.length : index;
  };
  const entries: NavLink[] = [
    ...moduleNavLinks("flat"),
    {
      id: "social",
      label: english.shell.social,
      icon: Icons.messageSquare,
      href: (slug) => moduleTabPath(slug, "Social"),
      activePrefix: (slug) => moduleTabPath(slug, "Social"),
      match: "prefix",
    },
    {
      id: "my-jobs",
      label: shellPageTitle.myJobs,
      icon: Icons.briefcase,
      href: (slug) => moduleTabPath(slug, "Approvals"),
      activePrefix: (slug) => moduleTabPath(slug, "Approvals"),
      match: "prefix",
    },
  ];
  entries.push({
    id: "forecasts",
    module: "Deals",
    feature: "forecasts",
    label: english.shell.forecasts,
    icon: Icons.barChart,
    href: (slug) => moduleTabPath(slug, "Forecasts"),
    match: "prefix",
  });
  return entries.sort((a, b) => rank(a.id) - rank(b.id));
}

/** The menu row of a made module. Its label is the name the organization gave it. */
export function madeModuleLink({ apiName, plural }: MadeModuleSummary): NavLink {
  return {
    id: apiName,
    module: apiName,
    label: plural,
    icon: Icons.grid,
    href: (slug) => moduleListDefaultPath(slug, apiName),
    activePrefix: (slug) => moduleTabPath(slug, apiName),
    match: "prefix",
  };
}

/** Documents is not a record module (no list/detail engine); it sits after Deals in the Sales group. */
const documentsLink: NavLink = {
  id: "documents",
  feature: "documents",
  label: english.shell.documents,
  icon: Icons.files,
  href: (slug: string) => moduleTabPath(slug, "Documents"),
  activePrefix: (slug: string) => moduleTabPath(slug, "Documents"),
  match: "prefix",
};

function withDocumentsAfterDeals(links: NavLink[]): NavLink[] {
  const dealsIndex = links.findIndex((link) => link.id === "deals");
  if (dealsIndex === -1) return [...links, documentsLink];
  return [...links.slice(0, dealsIndex + 1), documentsLink, ...links.slice(dealsIndex + 1)];
}

function navGroup(group: "sales" | "activities", label: string): NavGroup {
  const links = moduleNavLinks(group);
  return {
    id: group,
    label,
    icon: Icons.folder,
    links: group === "sales" ? withDocumentsAfterDeals(links) : links,
  };
}

export const shellNav: NavConfig = {
  links: [
    {
      id: "home",
      label: english.shell.home,
      icon: Icons.home,
      href: (slug) => `/crm/${slug}`,
      match: "exact",
      iconAccentToken: "--color-accent-blue",
    },
    {
      id: "workqueue",
      label: english.shell.workqueue,
      icon: Icons.task,
      href: (slug) => `/crm/${slug}/workqueue`,
      match: "exact",
      iconAccentToken: "--color-accent-orange",
    },
    {
      id: "reports",
      feature: "reports",
      label: english.shell.reports,
      icon: Icons.reports,
      href: (slug) => moduleTabPath(slug, "Reports"),
      match: "prefix",
      iconAccentToken: "--color-shell-rail-reports",
    },
    {
      id: "analytics",
      feature: "analytics",
      label: english.shell.analytics,
      icon: Icons.viewTypeChart,
      href: (slug) => moduleTabPath(slug, "Dashboards"),
      match: "prefix",
      iconAccentToken: "--color-accent-purple",
    },
    {
      id: "mcp",
      label: english.shell.mcp,
      icon: Icons.sparkles,
      href: (slug) => moduleTabPath(slug, "mcp"),
      match: "prefix",
      iconAccentToken: "--color-accent-orange",
    },
    {
      id: "my-requests",
      label: english.shell["my-requests"],
      icon: Icons.file,
      href: (slug) => `/crm/${slug}/my-requests`,
      match: "prefix",
      iconAccentToken: "--color-accent-blue",
    },
  ],
  sections: [
    {
      id: "teamspace",
      label: english.shell.teamspace,
      groups: [
        navGroup("sales", english.shell.sales),
        navGroup("activities", english.shell.activities),
        {
          id: "integrations",
          label: english.shell.integrations,
          icon: Icons.folder,
          links: [
            {
              id: "visits",
              label: english.shell.visits,
              icon: Icons.activity,
              href: (slug) => moduleTabPath(slug, "Visits"),
              activePrefix: (slug) => moduleTabPath(slug, "Visits"),
              match: "prefix",
            },
          ],
        },
      ],
      links: flatNavLinks(),
    },
  ],
};

const appLink = (
  id: "abm" | "incentives" | "partner-commissions",
  icon: Icon,
  iconAccentToken: NavLinkIconAccentToken,
): NavLink => ({
  id,
  label: english.shell[id],
  icon,
  href: (slug) => `/crm/${slug}/${id}`,
  match: "prefix",
  iconAccentToken,
});

/** The rows of each app's own workspace. An app that is not installed opens none. */
export const appNav: Readonly<Record<MenuAppId, NavConfig>> = {
  abm: {
    links: [{ ...appLink("abm", Icons.recordTag, "--color-accent-red"), feature: "abm" }],
    sections: [],
  },
  incentives: {
    links: [appLink("incentives", Icons.wallet, "--color-accent-blue")],
    sections: [],
  },
  prm: {
    links: [
      ...moduleNavLinks("prm"),
      // Shown to people who manage partners or approve their commissions.
      appLink("partner-commissions", Icons.wallet, "--color-accent-orange"),
    ],
    sections: [],
  },
};

/** The workspace a page belongs to; every page that no app claims is the CRM's. */
export const workspaceAt = (orgSlug: string, pathname: string): Workspace =>
  MENU_APPS.find((app) =>
    appNav[app].links.some((link) => isNavLinkActive(link, orgSlug, pathname)),
  ) ?? "crm";

const settingsRoot = (slug: string) => `/crm/${slug}/settings`;

/** The settings of the shared list that have a page, as links of the side menu. */
export const settingsNav: readonly NavLink[] = setupCategories.flatMap(({ id: group, items }) =>
  items.flatMap(({ id, href, disabled, also = [] }): NavLink[] =>
    href && !disabled
      ? [
          {
            id,
            label: english.setup.items[id as keyof typeof english.setup.items],
            icon: Icons.settings,
            href,
            match: "prefix",
            group,
            ...(also.length > 0
              ? { alsoActive: (slug) => also.map((path) => `${settingsRoot(slug)}/${path}`) }
              : {}),
          },
        ]
      : [],
  ),
);

/**
 * One row of the top-bar `Create Records` menu. Rows carry no icon: the spec measures the same
 * plus glyph on every module row (record-detail.md › Global create menu › Module list). A module
 * joins the menu by adding a row here; its page path stays with the module's own routes.
 */
export interface CreateRecordEntry {
  id: string;
  label: string;
  path: (orgSlug: string) => string;
}

/** The order of the menu in the reference; what is not named here comes after it. */
const CREATE_ORDER = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Tasks",
  "Meetings",
  "Events",
  "Calls",
  "Price_Books",
  "Products",
  "Quotes",
  "Invoices",
  "Sales_Orders",
  "Solutions",
  "Purchase_Orders",
  "Vendors",
  "Cases",
  "Services__s",
  "Appointments__s",
];

export const createRecordsNav: readonly CreateRecordEntry[] = getModuleEntries()
  .map((definition) => ({
    id: definition.apiName as string,
    label: definition.singularLabel,
    path: (slug: string) => moduleCreatePath(slug, definition.tab),
  }))
  .sort((a, b) => {
    const [first, second] = [a, b].map(({ id }) => {
      const at = CREATE_ORDER.indexOf(id);
      return at === -1 ? CREATE_ORDER.length : at;
    }) as [number, number];
    return first - second;
  });

export function isNavLinkActive(link: NavLink, orgSlug: string, pathname: string): boolean {
  const href = link.href(orgSlug).split("?")[0] ?? "";
  const prefixRoot = link.activePrefix?.(orgSlug) ?? href;
  const under = (root: string) => pathname === root || pathname.startsWith(`${root}/`);
  return (
    (link.id === "calendar-booking" && under(`/crm/${orgSlug}/settings/booking`)) ||
    pathname === href ||
    (link.match === "prefix" && under(prefixRoot)) ||
    (link.alsoActive?.(orgSlug).some(under) ?? false)
  );
}
