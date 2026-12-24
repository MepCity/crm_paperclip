import { describe, expect, it } from "vitest";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { getModuleScreens } from "@/modules/registry";
import { setupCategories } from "@/modules/setup/setup-data";
import {
  appNav,
  createRecordsNav,
  flatNavOrder,
  isNavLinkActive,
  type NavLink,
  navLinkIconClassName,
  settingsNav,
  shellNav,
  workspaceAt,
} from "./nav";

describe("navLinkIconClassName", () => {
  const baseLink: NavLink = {
    id: "leads",
    label: "Leads",
    icon: Icons.building,
    href: (slug) => `/crm/${slug}/leads`,
    match: "prefix",
  };

  it("returns base class for non-nested links regardless of active state", () => {
    expect(navLinkIconClassName(baseLink, { nested: false, active: false })).toBe(
      "size-(--size-rail-icon) shrink-0",
    );
    expect(navLinkIconClassName(baseLink, { nested: false, active: true })).toBe(
      "size-(--size-rail-icon) shrink-0",
    );
  });

  it("applies text-rail-icon for nested inactive links and keeps base for nested active links", () => {
    expect(navLinkIconClassName(baseLink, { nested: true, active: false })).toBe(
      "size-(--size-rail-icon) shrink-0 text-rail-icon",
    );
    expect(navLinkIconClassName(baseLink, { nested: true, active: true })).toBe(
      "size-(--size-rail-icon) shrink-0",
    );
  });

  it("edge case: applies icon accent token class over nested and active states", () => {
    const accentedLink: NavLink = {
      ...baseLink,
      iconAccentToken: "--color-accent-blue",
    };
    expect(navLinkIconClassName(accentedLink, { nested: false, active: false })).toBe(
      "size-(--size-rail-icon) shrink-0 text-accent-blue",
    );
    expect(navLinkIconClassName(accentedLink, { nested: true, active: false })).toBe(
      "size-(--size-rail-icon) shrink-0 text-accent-blue",
    );
    expect(navLinkIconClassName(accentedLink, { nested: true, active: true })).toBe(
      "size-(--size-rail-icon) shrink-0 text-accent-blue",
    );
  });
});

describe("shellNav", () => {
  it("defines top-level pinned links and teamspace section structure", () => {
    expect(shellNav.links.map((link) => link.id)).toEqual([
      "home",
      "workqueue",
      "reports",
      "analytics",
      "mcp",
      "my-requests",
    ]);
    const workqueueLink = shellNav.links[1];
    if (!workqueueLink) throw new Error("Missing Workqueue link");
    expect(workqueueLink.href("acme")).toBe("/crm/acme/workqueue");
    expect(isNavLinkActive(workqueueLink, "acme", "/crm/acme/workqueue")).toBe(true);

    const reportsLink = shellNav.links.find((link) => link.id === "reports");
    expect(reportsLink?.href("acme")).toBe("/crm/acme/tab/Reports");
    if (reportsLink) {
      expect(isNavLinkActive(reportsLink, "acme", "/crm/acme/tab/Reports/sample-report-1")).toBe(
        true,
      );
    }
    const analyticsLink = shellNav.links.find((link) => link.id === "analytics");
    expect(analyticsLink?.href("acme")).toBe("/crm/acme/tab/Dashboards");
    if (analyticsLink) {
      expect(isNavLinkActive(analyticsLink, "acme", "/crm/acme/tab/Dashboards")).toBe(true);
    }
    const homeLink = shellNav.links[0];
    expect(homeLink).toBeDefined();
    if (!homeLink) return;

    expect(isNavLinkActive(homeLink, "acme", "/crm/acme/workqueue")).toBe(false);
    expect(homeLink.id).toBe("home");
    expect(homeLink.label).toBe("Home");
    expect(homeLink.icon).toBe(Icons.home);
    expect(homeLink.match).toBe("exact");
    expect(homeLink.iconAccentToken).toBe("--color-accent-blue");
    expect(homeLink.href("acme")).toBe("/crm/acme");

    expect(shellNav.sections).toHaveLength(1);
    const teamspace = shellNav.sections[0];
    expect(teamspace).toBeDefined();
    if (!teamspace) return;

    expect(teamspace.id).toBe("teamspace");
    expect(teamspace.label).toBe("Teamspace");
    expect(teamspace.groups.map((group) => group.id)).toEqual([
      "sales",
      "activities",
      "integrations",
    ]);
  });

  it("populates sales and activities groups from module screen registry", () => {
    const teamspace = shellNav.sections[0];
    const salesGroup = teamspace?.groups.find((group) => group.id === "sales");
    const activitiesGroup = teamspace?.groups.find((group) => group.id === "activities");

    expect(salesGroup).toBeDefined();
    expect(activitiesGroup).toBeDefined();

    const screens = getModuleScreens();
    const expectedSalesModules = screens.filter(
      (screen) => (screen.navigation.group ?? "sales") === "sales",
    );
    const expectedActivitiesModules = screens.filter(
      (screen) => screen.navigation.group === "activities",
    );
    const salesIds = expectedSalesModules.map((screen) => screen.navigation.id);
    salesIds.splice(salesIds.indexOf("deals") + 1, 0, "documents");
    expect(salesGroup?.links.map((link) => link.id)).toEqual(salesIds);
    expect(activitiesGroup?.links.map((link) => link.id)).toEqual(
      expectedActivitiesModules.map((screen) => screen.navigation.id),
    );

    for (const link of salesGroup?.links ?? []) {
      expect(link.match).toBe("prefix");
      expect(link.href("acme")).toContain("/crm/acme/");
      expect(link.activePrefix?.("acme")).toContain("/crm/acme/");
    }
  });

  it("keeps Campaigns in Sales and places Solutions and Cases as ungrouped rows in reference order", () => {
    const teamspace = shellNav.sections[0];
    const sales = teamspace?.groups.find((group) => group.id === "sales");
    expect(sales?.links.map((link) => link.id)).toEqual([
      "leads",
      "contacts",
      "accounts",
      "deals",
      "documents",
      "campaigns",
    ]);
    expect(teamspace?.links?.map((link) => link.id)).toEqual([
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
      "cases",
      "my-jobs",
      "services",
      "appointments",
      "projects",
    ]);
  });

  it("lists the full reference order of ungrouped rows with Solutions before Cases", () => {
    expect(flatNavOrder.indexOf("solutions")).toBeLessThan(flatNavOrder.indexOf("cases"));
    expect(flatNavOrder).toEqual([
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
    ]);
  });

  it("opens disconnected integrations without list or create routes", () => {
    const teamspace = shellNav.sections[0];
    const visits = teamspace?.groups.find((group) => group.id === "integrations")?.links[0];
    const social = teamspace?.links?.find((link) => link.id === "social");
    for (const [link, tab] of [
      [visits, "Visits"],
      [social, "Social"],
    ] as const) {
      expect(link).toBeDefined();
      if (!link) continue;
      expect(link.href("demo")).toBe(`/crm/demo/tab/${tab}`);
      expect(isNavLinkActive(link, "demo", `/crm/demo/tab/${tab}`)).toBe(true);
      expect(isNavLinkActive(link, "demo", "/crm/demo/tab/Leads")).toBe(false);
      expect(createRecordsNav.some((entry) => entry.id === tab)).toBe(false);
    }
  });

  it("gives every module row its own glyph", () => {
    const teamspace = shellNav.sections[0];
    const rows = [
      ...(teamspace?.groups.flatMap((g) => g.links) ?? []),
      ...(teamspace?.links ?? []),
    ];
    const glyphs = rows.filter((l) => l.id !== "accounts").map((l) => l.icon);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    expect(rows.find((l) => l.id === "accounts")?.icon).toBe(Icons.building);
  });

  it("edge case: generates valid paths for empty and complex organization slugs", () => {
    const homeLink = shellNav.links[0];
    expect(homeLink?.href("")).toBe("/crm/");
    expect(homeLink?.href("org-with-hyphens-123")).toBe("/crm/org-with-hyphens-123");

    const teamspace = shellNav.sections[0];
    const firstGroupLink = teamspace?.groups[0]?.links[0];
    expect(firstGroupLink).toBeDefined();
    if (!firstGroupLink) return;

    expect(firstGroupLink.href("org-with-hyphens-123")).toContain("/crm/org-with-hyphens-123/");
    expect(firstGroupLink.activePrefix?.("org-with-hyphens-123")).toContain(
      "/crm/org-with-hyphens-123/",
    );
  });
});

describe("the workspaces of the installed apps", () => {
  it("keeps their rows out of the menu of the CRM", () => {
    const crm = shellNav.sections.flatMap(({ groups, links }) => [
      ...groups.flatMap((group) => group.links),
      ...(links ?? []),
    ]);
    const inCrm = new Set([...shellNav.links, ...crm].map(({ id }) => id));
    const rows = Object.values(appNav).map(({ links }) => links.map(({ id }) => id));
    expect(rows).toEqual([
      ["abm"],
      ["incentives"],
      ["partner-companies", "partner-contacts", "deal-registrations", "partner-commissions"],
    ]);
    expect(rows.flat().filter((id) => inCrm.has(id))).toEqual([]);
  });

  it("knows the workspace of a page by its address", () => {
    const at = (page: string) => workspaceAt("acme", `/crm/acme${page}`);
    expect(at("/tab/PartnerCompanies/list")).toBe("prm");
    expect(at("/partner-commissions/plans")).toBe("prm");
    expect(at("/abm/setup")).toBe("abm");
    expect(at("/incentives")).toBe("incentives");
    for (const page of ["", "/tab/Leads/list", "/settings/partner-programs", "/abmx"])
      expect(at(page)).toBe("crm");
  });
});

describe("settingsNav", () => {
  const link = (id: string) => {
    const found = settingsNav.find((entry) => entry.id === id);
    if (!found) throw new Error(`No settings entry ${id}`);
    return found;
  };

  it("holds every built page of the settings home, in its order and under its names", () => {
    const built = setupCategories.flatMap(({ id: group, items }) =>
      items.filter(({ href, disabled }) => href && !disabled).map(({ id }) => ({ group, id })),
    );
    expect(settingsNav.map(({ id, group }) => ({ group, id }))).toEqual(built);
    for (const { id, label } of settingsNav)
      expect(label).toBe(english.setup.items[id as keyof typeof english.setup.items]);
  });

  it("has the groups and the general entries of the reference", () => {
    expect(setupCategories.map(({ id }) => id)).toEqual([
      "general",
      "security-control",
      "channels",
      "customization",
      "automation",
      "process-management",
      "experience-center",
      "data-administration",
      "marketplace",
      "developer-hub",
      "smart-ai",
      "cpq",
      "prm",
    ]);
    expect(setupCategories[0]?.items.map(({ id }) => id)).toEqual([
      "personal-settings",
      "users",
      "company-details",
      "calendar-booking",
      "motivator",
      "agents",
    ]);
  });

  it("marks an entry on its own page, its tabs and the pages below, not on others", () => {
    for (const [id, pages] of [
      ["personal-settings", ["personal-settings", "accessibility"]],
      ["users", ["users", "groups", "activate-users"]],
      ["company-details", ["company-details", "currencies", "holidays", "fiscal-year/edit"]],
      ["roles-sharing", ["roles", "data-sharing"]],
      ["email", ["email-configuration/email-sharing", "bcc-dropbox"]],
      ["modules-and-fields", ["modules", "web-tabs", "global-sets", "field-masking"]],
      ["templates", ["templates"]],
      ["webforms", ["webforms", "webforms/new"]],
      ["sandbox", ["sandbox", "sandbox/1"]],
    ] as const) {
      for (const page of pages) {
        const path = `/crm/acme/settings/${page}`;
        expect(settingsNav.filter((entry) => isNavLinkActive(entry, "acme", path))).toEqual([
          link(id),
        ]);
      }
      expect(isNavLinkActive(link(id), "acme", "/crm/acme/settings")).toBe(false);
    }
    expect(isNavLinkActive(link("calendar-booking"), "acme", "/crm/acme/settings/calendar")).toBe(
      false,
    );
  });

  it("builds addresses for any organization", () => {
    expect(link("users").href("acme-team_42")).toBe("/crm/acme-team_42/settings/users");
    expect(link("google-extensions").href("demo")).toBe("/crm/demo/settings/extensions/google");
  });
});

describe("createRecordsNav", () => {
  it("has one entry for each registered module, under its own name and address", () => {
    const entries = new Map(createRecordsNav.map((entry) => [entry.id, entry]));
    expect(entries.size).toBe(createRecordsNav.length);
    const screens = getModuleScreens();
    expect(entries.size).toBe(screens.length);
    for (const { apiName, singularLabel, tab } of screens) {
      expect(entries.get(apiName)?.label).toBe(singularLabel);
      expect(entries.get(apiName)?.path("another_slug-99")).toBe(
        `/crm/another_slug-99/tab/${tab}/create`,
      );
    }
  });
});

describe("isNavLinkActive", () => {
  const exactLink: NavLink = {
    id: "home",
    label: "Home",
    icon: Icons.home,
    href: (slug) => `/crm/${slug}`,
    match: "exact",
  };

  const prefixLink: NavLink = {
    id: "leads",
    label: "Leads",
    icon: Icons.building,
    href: (slug) => `/crm/${slug}/leads`,
    match: "prefix",
  };

  const prefixWithCustomActiveRoot: NavLink = {
    id: "leads-view",
    label: "Leads",
    icon: Icons.building,
    href: (slug) => `/crm/${slug}/leads/view/all`,
    activePrefix: (slug) => `/crm/${slug}/leads`,
    match: "prefix",
  };

  it("matches exact links only when pathname is an identical match", () => {
    expect(isNavLinkActive(exactLink, "acme", "/crm/acme")).toBe(true);
    expect(isNavLinkActive(exactLink, "acme", "/crm/acme/")).toBe(false);
    expect(isNavLinkActive(exactLink, "acme", "/crm/acme/settings")).toBe(false);
    expect(isNavLinkActive(exactLink, "acme", "/crm/other")).toBe(false);
  });

  it("matches prefix links for exact root and nested subpaths", () => {
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads")).toBe(true);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads/")).toBe(true);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads/12345")).toBe(true);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads/view/custom")).toBe(true);
  });

  it("edge case: does not match partial string prefix without path separator boundary", () => {
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads-archive")).toBe(false);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/lead")).toBe(false);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/acme/leads_all")).toBe(false);
  });

  it("edge case: respects activePrefix when different from href", () => {
    expect(isNavLinkActive(prefixWithCustomActiveRoot, "acme", "/crm/acme/leads/view/all")).toBe(
      true,
    );
    expect(isNavLinkActive(prefixWithCustomActiveRoot, "acme", "/crm/acme/leads")).toBe(true);
    expect(isNavLinkActive(prefixWithCustomActiveRoot, "acme", "/crm/acme/leads/create")).toBe(
      true,
    );
    expect(
      isNavLinkActive(prefixWithCustomActiveRoot, "acme", "/crm/acme/leads-archived/create"),
    ).toBe(false);
  });

  it("edge case: returns false for unknown and completely unrelated paths", () => {
    expect(isNavLinkActive(exactLink, "acme", "")).toBe(false);
    expect(isNavLinkActive(exactLink, "acme", "/")).toBe(false);
    expect(isNavLinkActive(prefixLink, "acme", "/unknown/route")).toBe(false);
    expect(isNavLinkActive(prefixLink, "acme", "/crm/second/leads")).toBe(false);
  });
});
