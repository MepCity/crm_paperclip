import { describe, expect, it } from "vitest";
import { setupCategories } from "@/modules/setup/setup-data";
import {
  accessSettingsNav,
  isNavLinkActive,
  isNavLinkAllowed,
  isSettingsPageAllowed,
  type NavConfig,
  navWithoutLink,
  settingsNav,
  settingsNavFor,
  shellNav,
} from "./nav";

describe("settingsNavFor", () => {
  it("hides the access links without user management", () => {
    expect(settingsNavFor(false)).toEqual(settingsNav);
  });

  it("adds the access links after the General group", () => {
    const ids = settingsNavFor(true).map((link) => link.id);
    expect(ids).toHaveLength(settingsNav.length + accessSettingsNav.length);
    expect(ids.slice(0, 8)).toEqual([
      "general",
      "users",
      "personal-settings",
      "company-details",
      "currencies",
      "taxes",
      "calendar-booking",
      "motivator-settings",
    ]);
    expect(ids.slice(8, 11)).toEqual(["profiles", "roles", "field-permissions"]);
    // Groups and Data Sharing Settings are tabs of the Users and Roles pages.
    const roles = accessSettingsNav.find((link) => link.id === "roles");
    expect(roles?.label).toBe("Roles and Sharing");
    expect(roles && isNavLinkActive(roles, "acme", "/crm/acme/settings/data-sharing")).toBe(true);
    const users = settingsNav.find((link) => link.id === "users");
    expect(users && isNavLinkActive(users, "acme", "/crm/acme/settings/groups")).toBe(true);
    expect(users && isNavLinkActive(users, "acme", "/crm/acme/settings/activate-users")).toBe(true);
    expect(users && isNavLinkActive(users, "acme", "/crm/acme/settings/profiles")).toBe(false);
    expect(accessSettingsNav.every((link) => link.requiresUserManagement)).toBe(true);
  });
});

describe("navWithoutLink", () => {
  it("removes the feeds entry everywhere and keeps the rest", () => {
    const collect = (c: NavConfig) => [
      ...c.links,
      ...c.sections.flatMap((s) => [...s.groups.flatMap((g) => g.links), ...(s.links ?? [])]),
    ];
    expect(collect(shellNav).some((l) => l.id === "feeds")).toBe(true);
    const stripped = navWithoutLink(shellNav, "feeds");
    expect(collect(stripped).some((l) => l.id === "feeds")).toBe(false);
    expect(collect(stripped)).toHaveLength(collect(shellNav).length - 1);
  });
});

describe("the pages of data administration", () => {
  const allowed = (kind: string, dataManagement: boolean) =>
    settingsNav
      .filter(({ group }) => group === "Data Administration")
      .filter((link) =>
        isNavLinkAllowed(link, {
          profile: { kind },
          modules: {},
          features: {},
          admin: { dataManagement },
        } as never),
      )
      .map(({ id }) => id);

  it("shows storage and tools with data management, the rest to administrators only", () => {
    const custom = allowed("custom", true);
    expect(custom).toEqual(expect.arrayContaining(["storage", "admin-tools"]));
    expect(custom).not.toContain("data-backup");
    expect(custom).not.toContain("remove-sample-data");
    for (const id of ["data-backup", "remove-sample-data", "storage", "admin-tools"]) {
      expect(allowed("administrator", true)).toContain(id);
      expect(allowed("standard", false)).not.toContain(id);
    }
  });
});

describe("the Forecasts entry", () => {
  const link = shellNav.sections
    .flatMap((section) => section.links ?? [])
    .find((entry) => entry.id === "forecasts");
  const allowed = (forecasts: boolean, deals: boolean) =>
    isNavLinkAllowed(
      link as NonNullable<typeof link>,
      {
        modules: { Deals: { view: deals } },
        features: { forecasts: { view: forecasts } },
        admin: {},
      } as never,
    );

  it("needs the permission and the Deals module", () => {
    expect(link?.href("acme")).toBe("/crm/acme/tab/Forecasts");
    expect(allowed(true, true)).toBe(true);
    expect(allowed(false, true)).toBe(false);
    expect(allowed(true, false)).toBe(false);
  });
});

it("account-based marketing is for who may see its segments or set it up", () => {
  const link = shellNav.sections[0]?.links?.find((entry) => entry.id === "abm");
  const allowed = (view: boolean, manageAbm: boolean) =>
    link &&
    isNavLinkAllowed(link, {
      ...{ profile: { kind: "standard" }, modules: {} },
      ...{ features: { abm: { view } }, admin: { manageAbm } },
    } as never);
  expect([allowed(false, false), allowed(true, false), allowed(false, true)]).toEqual([
    false,
    true,
    true,
  ]);
});

it("offers somebody without rights only the settings whose pages open for everybody", () => {
  const offered = (kind: string) =>
    setupCategories
      .flatMap(({ items }) => items)
      .filter(({ disabled, href }) => !disabled && href)
      .filter(({ id }) =>
        isSettingsPageAllowed(id, {
          profile: { kind },
          modules: {},
          features: {},
          admin: {},
        } as never),
      )
      .map(({ id }) => id);
  expect(offered("standard").sort()).toEqual([
    "export",
    "import",
    "personal-settings",
    "recycle-bin",
    "users",
  ]);
  expect(offered("administrator")).toContain("client-script");
});
