import { describe, expect, it } from "vitest";
import { Icons } from "@/components/ui/icon";
import { getModuleScreens } from "@/modules/registry";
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
  it("defines settings links in group order", () => {
    expect(settingsNav.map((link) => link.id)).toEqual([
      "general",
      "users",
      "personal-settings",
      "company-details",
      "currencies",
      "taxes",
      "calendar-booking",
      "motivator-settings",
      "compliance-settings",
      "email",
      "webforms",
      "portals",
      "partner-programs",
      "import-history",
      "export-history",
      "data-backup",
      "remove-sample-data",
      "storage",
      "admin-tools",
      "sandbox",
      "copy-customization",
      "modules-and-fields",
      "translations",
      "pipelines",
      "workflow-rules",
      "schedules",
      "assignment-rules",
      "scoring-rules",
      "cadences",
      "approval-processes",
      "review-processes",
      "signals",
      "commandcenter",
      "google-extensions",
      "functions",
      "variables",
      "data-model",
      "ui-builder",
      "queries",
      "connections",
      "api",
    ]);
    const [general, members] = settingsNav;
    const calendarBooking = settingsNav.find((link) => link.id === "calendar-booking");

    expect(general).toEqual({
      id: "general",
      label: "General",
      icon: Icons.settings,
      href: expect.any(Function),
      match: "exact",
      group: "General",
    });
    expect(members).toEqual({
      id: "users",
      label: "Users",
      icon: Icons.users,
      href: expect.any(Function),
      alsoActive: expect.any(Function),
      match: "prefix",
      group: "General",
    });
    expect(calendarBooking).toEqual({
      id: "calendar-booking",
      label: "Calendar Booking",
      icon: Icons.calendar,
      href: expect.any(Function),
      match: "exact",
      group: "General",
    });

    expect(general?.href("acme")).toBe("/crm/acme/settings");
    expect(members?.href("acme")).toBe("/crm/acme/settings/users");
    expect(calendarBooking?.href("acme")).toBe("/crm/acme/settings/calendar-booking");
  });

  it("groups calendar booking under General and matches only its own settings page", () => {
    const generalLinks = settingsNav.filter((link) => link.group === "General");
    expect(generalLinks.map((link) => link.label)).toEqual([
      "General",
      "Users",
      "Personal Settings",
      "Company Details",
      "Currencies",
      "Taxes",
      "Calendar Booking",
      "Motivator",
    ]);

    const bookingLink = settingsNav.find((link) => link.id === "calendar-booking");
    expect(bookingLink).toBeDefined();
    if (!bookingLink) return;

    const path = "/crm/acme/settings/calendar-booking";
    expect(bookingLink.href("acme")).toBe(path);
    expect(bookingLink.match).toBe("exact");
    expect(isNavLinkActive(bookingLink, "acme", path)).toBe(true);
    expect(isNavLinkActive(bookingLink, "acme", "/crm/acme/settings")).toBe(false);
    expect(isNavLinkActive(bookingLink, "acme", `${path}/subpage`)).toBe(false);
  });

  it("resolves company, currency and personal settings without matching sibling routes", () => {
    for (const id of ["company-details", "currencies", "personal-settings"]) {
      const link = settingsNav.find((entry) => entry.id === id);
      expect(link).toBeDefined();
      if (!link) continue;
      const path = `/crm/example/settings/${id}`;
      expect(link.href("example")).toBe(path);
      expect(isNavLinkActive(link, "example", path)).toBe(true);
      expect(isNavLinkActive(link, "example", "/crm/example/settings")).toBe(false);
    }
  });

  it("exposes Email under Channels and keeps it active on configuration subtabs", () => {
    const email = settingsNav.find((link) => link.id === "email");
    expect(email?.group).toBe("Channels");
    expect(email?.href("demo")).toBe("/crm/demo/settings/email-configuration");
    if (!email) return;
    expect(
      isNavLinkActive(email, "demo", "/crm/demo/settings/email-configuration/email-sharing"),
    ).toBe(true);
    expect(isNavLinkActive(email, "demo", "/crm/demo/settings/users")).toBe(false);
  });

  it("exposes Webforms under Channels and matches its settings page", () => {
    const webforms = settingsNav.find((link) => link.id === "webforms");
    expect(webforms?.group).toBe("Channels");
    expect(webforms?.href("demo")).toBe("/crm/demo/settings/webforms");
    if (!webforms) return;
    expect(isNavLinkActive(webforms, "demo", "/crm/demo/settings/webforms")).toBe(true);
    expect(isNavLinkActive(webforms, "demo", "/crm/demo/settings/webforms/new")).toBe(true);
    expect(isNavLinkActive(webforms, "demo", "/crm/demo/settings/users")).toBe(false);
  });

  it("exposes Portals under Channels and matches its settings page", () => {
    const portals = settingsNav.find((link) => link.id === "portals");
    expect(portals?.group).toBe("Channels");
    expect(portals?.href("demo")).toBe("/crm/demo/settings/portals");
    if (!portals) return;
    expect(isNavLinkActive(portals, "demo", "/crm/demo/settings/portals")).toBe(true);
    expect(isNavLinkActive(portals, "demo", "/crm/demo/settings/portals/users")).toBe(true);
    expect(isNavLinkActive(portals, "demo", "/crm/demo/settings/users")).toBe(false);
  });

  it("exposes Google under Marketplace and matches its settings page", () => {
    const google = settingsNav.find((link) => link.id === "google-extensions");
    expect(google?.group).toBe("Marketplace");
    expect(google?.href("demo")).toBe("/crm/demo/settings/extensions/google");
    if (!google) return;
    expect(isNavLinkActive(google, "demo", "/crm/demo/settings/extensions/google")).toBe(true);
    expect(isNavLinkActive(google, "demo", "/crm/demo/settings/users")).toBe(false);
  });

  it("groups transfer history links and matches only their own settings page", () => {
    const historyLinks = settingsNav.filter((link) => link.group === "Data Administration");
    expect(historyLinks.map((link) => link.label)).toEqual([
      "Import History",
      "Export History",
      "Data Backup",
      "Remove Sample Data",
      "Storage",
      "Admin Tools",
      "Sandbox",
      "Copy Customization",
    ]);

    const pages = [
      "import-history",
      "export-history",
      "data-backup",
      "remove-sample-data",
      "storage",
      "admintools",
      "sandbox",
      "copy-customization-new",
    ];
    for (const [index, link] of historyLinks.entries()) {
      const page = pages[index];
      const path = `/crm/acme/settings/${page}`;
      // The change set of a sandbox is a page below the list.
      const hasPagesBelow = page === "sandbox";
      expect(link.href("acme")).toBe(path);
      expect(link.match).toBe(hasPagesBelow ? "prefix" : "exact");
      expect(isNavLinkActive(link, "acme", path)).toBe(true);
      expect(isNavLinkActive(link, "acme", "/crm/acme/settings")).toBe(false);
      expect(isNavLinkActive(link, "acme", `${path}/other`)).toBe(hasPagesBelow);
    }
  });

  it("edge case: generates correct paths for empty and non-standard organization slugs without accent tokens", () => {
    const [general, members] = settingsNav;
    expect(general?.href("")).toBe("/crm//settings");
    expect(members?.href("acme-team_42")).toBe("/crm/acme-team_42/settings/users");
    expect(general?.iconAccentToken).toBeUndefined();
    expect(members?.iconAccentToken).toBeUndefined();
    expect(general?.activePrefix).toBeUndefined();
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
