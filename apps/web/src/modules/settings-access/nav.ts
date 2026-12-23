import type { NavLink } from "@/components/shell/nav";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";

/**
 * Access settings links (ADR 0017 §9). As in the reference, Groups is a tab of the Users page and
 * Data Sharing Settings a tab of "Roles and Sharing", so neither has its own menu entry.
 */
export const accessSettingsNav: readonly NavLink[] = [
  {
    id: "profiles",
    label: english.shell.profiles,
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/profiles`,
    activePrefix: (slug) => `/crm/${slug}/settings/profiles`,
    match: "prefix",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
  {
    id: "roles",
    label: english.shell.roles,
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/roles`,
    activePrefix: (slug) => `/crm/${slug}/settings/roles`,
    alsoActive: (slug) => [`/crm/${slug}/settings/data-sharing`],
    match: "prefix",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
  {
    id: "field-permissions",
    label: english.shell["field-permissions"],
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/field-permissions`,
    activePrefix: (slug) => `/crm/${slug}/settings/field-permissions`,
    match: "prefix",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
  {
    id: "territory-management",
    label: english.shell["territory-management"],
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/territories`,
    activePrefix: (slug) => `/crm/${slug}/settings/territories`,
    match: "prefix",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
  {
    id: "login-history",
    label: english.shell["login-history"],
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/login-history`,
    match: "exact",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
  {
    id: "audit-log",
    label: english.shell["audit-log"],
    icon: Icons.settings,
    href: (slug) => `/crm/${slug}/settings/audit-log`,
    match: "exact",
    group: english.shell.usersAndControl,
    requiresUserManagement: true,
  },
];
