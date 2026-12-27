import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { TeamspacesProvider } from "@/modules/teamspaces/context";
import { render } from "@/test/render";
import { AppShell } from "./app-shell";

const page = vi.hoisted(() => ({ path: "/crm/acme" }));
vi.mock("next/navigation", () => ({
  usePathname: () => page.path,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const organizations = [{ name: "Acme", slug: "acme" }];
const user = { id: "user-1", name: "Example User", email: "user@example.test" };

function mount() {
  return render(
    <AppShell orgSlug="acme" organizations={organizations} user={user}>
      <p>Page body</p>
    </AppShell>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});
afterEach(() => {
  page.path = "/crm/acme";
  cleanup();
  vi.unstubAllGlobals();
});

test("lays out rail, top bar and main content area", () => {
  mount();
  const rail = screen.getByRole("complementary", { name: "Navigation rail" });
  expect(within(rail).getByRole("navigation", { name: "Main navigation" })).toBeTruthy();
  const banner = screen.getByRole("banner");
  expect(within(banner).getByRole("heading", { level: 1 })).toBeTruthy();
  const main = screen.getByRole("main");
  expect(main.id).toBe("main-content");
  expect(within(main).getByText("Page body")).toBeTruthy();
  expect(rail.contains(main)).toBe(false);
  expect(banner.contains(main)).toBe(false);
});

test("top bar holds settings link scoped to the org and the user menu", () => {
  mount();
  const banner = screen.getByRole("banner");
  expect(within(banner).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe(
    "/crm/acme/settings",
  );
  expect(within(banner).getByRole("link", { name: "Calendar" }).getAttribute("href")).toBe(
    "/crm/acme/calendar",
  );
  expect(within(banner).getByRole("button", { name: "User menu" })).toBeTruthy();
});

test("rail links use the org slug", () => {
  mount();
  const rail = screen.getByRole("complementary", { name: "Navigation rail" });
  for (const link of within(rail).getAllByRole("link")) {
    expect(link.getAttribute("href")).toContain("/crm/acme");
  }
});

test("skip link targets the main landmark and comes first", () => {
  mount();
  const skip = screen.getByRole("link", { name: "Skip to content" });
  expect(skip.getAttribute("href")).toBe("#main-content");
  expect(document.body.querySelector("a")).toBe(skip);
});

const administrator = (over: Partial<ClientPermissions> = {}) =>
  ({
    profile: { kind: "administrator" },
    modules: {},
    features: {},
    admin: { manageMotivator: true, managePartners: true },
    ...over,
  }) as unknown as ClientPermissions;
const inside = (permissions: ClientPermissions, props: { motivator?: boolean } = {}) =>
  render(
    <PermissionsProvider permissions={permissions}>
      <AppShell
        orgSlug="acme"
        organizations={organizations}
        user={user}
        partnerCommissions
        {...props}
      >
        <p>Page body</p>
      </AppShell>
    </PermissionsProvider>,
  );
const rows = () =>
  within(screen.getByRole("navigation", { name: "Main navigation" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

test("a page of an installed app shows the menu of that app alone", () => {
  page.path = "/crm/acme/partner-commissions";
  inside(administrator({ closedApps: ["abm", "incentives"] }));
  expect(screen.getByRole("button", { name: "App menu: PRM" })).toBeTruthy();
  expect(rows()).toEqual([
    "Partner Companies",
    "Partner Contacts",
    "Deal Registrations",
    "Partner Commissions",
  ]);
});

test("without the app the menu of the CRM stays and names nothing of it", () => {
  page.path = "/crm/acme/partner-commissions";
  inside(administrator({ closedApps: ["abm", "incentives", "prm"] }));
  expect(screen.getByRole("button", { name: "App menu: Arslanlı CRM" })).toBeTruthy();
  expect(rows()).toContain("Leads");
  expect(rows().join()).not.toMatch(/Partner|Deal Registrations|Incentives|Account-Based/);
});

test("the entry Projects introduces them until they are installed or the person hides it", () => {
  const menu = (closedApps: string[], projectsHidden?: boolean) => {
    cleanup();
    render(
      <TeamspacesProvider
        value={{ spaces: [], current: "default", ...(projectsHidden ? { projectsHidden } : {}) }}
      >
        <PermissionsProvider permissions={administrator({ closedApps } as never)}>
          <AppShell orgSlug="acme" organizations={organizations} user={user}>
            <p>Page body</p>
          </AppShell>
        </PermissionsProvider>
      </TeamspacesProvider>,
    );
    return within(screen.getByRole("navigation", { name: "Main navigation" }))
      .queryByRole("link", { name: "Projects" })
      ?.getAttribute("href");
  };
  page.path = "/crm/acme/tab/Home/begin";
  expect(menu(["projects"])).toBe("/crm/acme/tab/Projects");
  expect(menu(["projects"], true)).toBeUndefined();
  expect(menu([], true)).toBe("/crm/acme/tab/Projects/list");
});

test("the bottom bar has the entries of the reference in its order", () => {
  inside(administrator({ closedApps: ["abm", "incentives", "prm"] }), { motivator: true });
  const bar = within(screen.getByRole("contentinfo"));
  const names = [...bar.getAllByRole("button"), ...bar.getAllByRole("link")]
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((control) => control.getAttribute("aria-label"));
  expect(names).toEqual([
    "My Pins",
    "Chats",
    "Contacts",
    "Commands",
    "Announcements",
    "Motivator",
    "Sticky Notes",
    "Activity Reminders",
    "Recent items",
    "Accessibility",
    "Help",
  ]);
  expect(bar.getByRole("link", { name: "Motivator" }).getAttribute("href")).toBe(
    "/crm/acme/motivator",
  );
});

test("Motivator leads to its settings while it is off, for who may switch it on", () => {
  inside(administrator());
  expect(screen.getByRole("link", { name: "Motivator" }).getAttribute("href")).toBe(
    "/crm/acme/settings/motivator",
  );
  cleanup();
  inside(administrator({ admin: {} } as never));
  expect(screen.queryByRole("link", { name: "Motivator" })).toBeNull();
});

test("calendar page keeps the product logo on top of the narrow left menu", () => {
  page.path = "/crm/acme/calendar";
  mount();
  const rail = screen.getByRole("complementary", { name: "Navigation rail" });
  expect(rail.className).toContain("w-20");
  const logo = within(rail).getByRole("link", { name: "Arslanlı CRM" });
  expect(logo.getAttribute("href")).toBe("/crm/acme");
});
