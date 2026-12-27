import type { ClientPermissions } from "@crm/core/access";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SettingsLayoutClient } from "@/app/crm/[orgSlug]/settings/layout-client";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { PermissionsProvider } from "@/lib/access/permissions";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { SetupScreen } from "@/modules/setup/setup-screen";
import { AppShell } from "./app-shell";
import { isNavLinkActive, type NavConfig, navLinkIconClassName, shellNav } from "./nav";
import { Navigation } from "./navigation";
import { PageHeader } from "./page-header";
import { PageTitle } from "./page-title";
import { SettingsNavigation } from "./settings-navigation";
import { useTaskRail } from "./task-rail";
import { UserMenu } from "./user-menu";

const navigation = vi.hoisted(() => ({
  path: "/crm/example",
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.path,
  useRouter: () => navigation,
}));

const organizations = [
  { name: "Example team", slug: "example" },
  { name: "Second team", slug: "second" },
  { name: "Create team", slug: "create" },
];
const user = { id: "user-test", name: "Example User", email: "user@example.test" };
const leadsLink = {
  id: "leads",
  label: "Leads",
  icon: Icons.building,
  href: (slug: string) => `/crm/${slug}/leads`,
  match: "prefix" as const,
};
const config: NavConfig = {
  links: [
    { id: "home", label: "Home", icon: Icons.home, href: (slug) => `/crm/${slug}`, match: "exact" },
  ],
  sections: [
    {
      id: "crm",
      label: "CRM Teamspace",
      groups: [
        {
          id: "sales",
          label: "Sales",
          icon: Icons.folder,
          links: [
            {
              id: "leads",
              label: "Leads",
              icon: Icons.building,
              href: (slug) => `/crm/${slug}/leads`,
              match: "prefix",
            },
          ],
        },
        { id: "empty", label: "Empty group", icon: Icons.folder, links: [] },
      ],
    },
    { id: "empty-section", label: "Empty section", groups: [] },
  ],
};

function classes(element: HTMLElement): Set<string> {
  return new Set(element.className.split(/\s+/));
}

beforeEach(() => {
  vi.clearAllMocks();
  navigation.path = "/crm/example";
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
});
afterEach(() => {
  cleanup();
  resetPreferenceStoreForTests();
  vi.unstubAllGlobals();
});

test("Pinned links without an icon accent token keep the previous icon class rules", () => {
  const link = config.links[0];
  const section = config.sections[0];
  const group = section?.groups[0];
  const leads = group?.links[0];
  const shellHome = shellNav.links[0];
  expect(link).toBeDefined();
  expect(leads).toBeDefined();
  expect(shellHome).toBeDefined();
  if (!link || !leads || !shellHome) {
    return;
  }
  expect(navLinkIconClassName(link, { nested: false, active: true })).toBe(
    "size-(--size-rail-icon) shrink-0",
  );
  expect(navLinkIconClassName(leads, { nested: true, active: false })).toContain("text-rail-icon");
  expect(navLinkIconClassName(leads, { nested: true, active: true })).toBe(
    "size-(--size-rail-icon) shrink-0",
  );
  expect(navLinkIconClassName(shellHome, { nested: false, active: true })).toContain(
    "text-accent-blue",
  );
});

test("Navigation renders configured links and populated groups, with correct active paths", () => {
  const view = render(<Navigation orgSlug="example" config={config} />);
  const home = screen.getByRole("link", { name: "Home" });
  expect(home.getAttribute("href")).toBe("/crm/example");
  expect(home.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Leads" }).getAttribute("aria-current")).toBeNull();
  expect(screen.queryByText("Empty group")).toBeNull();
  expect(screen.queryByText("Empty section")).toBeNull();
  navigation.path = "/crm/example/leads/record";
  view.rerender(<Navigation orgSlug="example" config={config} />);
  expect(screen.getByRole("link", { name: "Leads" }).getAttribute("aria-current")).toBe("page");
  expect(home.getAttribute("aria-current")).toBeNull();
  expect(isNavLinkActive(leadsLink, "example", "/crm/example/leads-other")).toBe(false);
});

test("Navigation groups collapse and expand with mouse and keyboard", async () => {
  const keyboard = userEvent.setup();
  render(<Navigation orgSlug="example" config={config} />);
  const group = screen.getByRole("button", { name: "Sales" });
  expect(group.getAttribute("aria-expanded")).toBe("true");
  await keyboard.click(group);
  expect(screen.queryByRole("link", { name: "Leads" })).toBeNull();
  await keyboard.keyboard("{Enter}");
  expect(screen.getByRole("link", { name: "Leads" })).toBeTruthy();
  await keyboard.keyboard(" ");
  expect(screen.queryByRole("link", { name: "Leads" })).toBeNull();
});

test("Default navigation renders Leads, Contacts, Accounts, Deals, Tasks, Meetings and Calls (under Activities) and omits empty groups", () => {
  render(<Navigation orgSlug="example" />);
  expect(screen.getAllByRole("link")).toHaveLength(30);
  expect(screen.getByRole("link", { name: "Forecasts" }).getAttribute("href")).toBe(
    "/crm/example/tab/Forecasts",
  );
  expect(screen.getByRole("link", { name: "Workqueue" }).getAttribute("href")).toBe(
    "/crm/example/workqueue",
  );
  expect(screen.getByRole("link", { name: "My Jobs" }).getAttribute("href")).toBe(
    "/crm/example/tab/Approvals",
  );
  expect(screen.getByRole("link", { name: "Reports" }).getAttribute("href")).toBe(
    "/crm/example/tab/Reports",
  );
  expect(screen.getByRole("link", { name: "Analytics" }).getAttribute("href")).toBe(
    "/crm/example/tab/Dashboards",
  );
  expect(screen.getByRole("link", { name: "Leads" }).getAttribute("href")).toBe(
    "/crm/example/tab/Leads/list",
  );
  expect(screen.getByRole("link", { name: "Contacts" }).getAttribute("href")).toBe(
    "/crm/example/tab/Contacts/list",
  );
  expect(screen.getByRole("link", { name: "Accounts" }).getAttribute("href")).toBe(
    "/crm/example/tab/Accounts/list",
  );
  expect(screen.getByRole("link", { name: "Deals" }).getAttribute("href")).toBe(
    "/crm/example/tab/Deals/list",
  );
  expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("href")).toBe(
    "/crm/example/tab/Tasks/list",
  );
  expect(screen.getByRole("link", { name: "Meetings" }).getAttribute("href")).toBe(
    "/crm/example/tab/Meetings/list",
  );
  expect(screen.getByRole("link", { name: "Calls" }).getAttribute("href")).toBe(
    "/crm/example/tab/Calls/list",
  );
  expect(screen.getByRole("button", { name: "Sales" })).toBeTruthy();
  const activities = screen.getByRole("button", { name: "Activities" });
  const sales = screen.getByRole("button", { name: "Sales" });
  const tasks = screen.getByRole("link", { name: "Tasks" });
  const meetings = screen.getByRole("link", { name: "Meetings" });
  const calls = screen.getByRole("link", { name: "Calls" });
  expect(activities.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tasks.compareDocumentPosition(meetings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(meetings.compareDocumentPosition(calls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tasks.compareDocumentPosition(sales) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(screen.getByRole("link", { name: "Deals" }).compareDocumentPosition(activities)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

test("User menu shows identity and initials and signs out", async () => {
  const keyboard = userEvent.setup();
  const signOut = vi.fn(async () => ({ ok: true as const }));
  render(<UserMenu user={user} onSignOut={signOut} />);
  expect(screen.getByRole("button", { name: "User menu" }).textContent).toBe("EU");
  await keyboard.tab();
  await keyboard.keyboard("{Enter}");
  expect(screen.getByText(user.name)).toBeTruthy();
  expect(screen.getByText(user.email)).toBeTruthy();
  // The last row, one step back from the first.
  await keyboard.keyboard("{ArrowUp}{Enter}");
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  expect(navigation.replace).toHaveBeenCalledWith("/sign-in");
  expect(navigation.refresh).toHaveBeenCalledOnce();
});

test("Failed sign out shows an error and preserves the session", async () => {
  const keyboard = userEvent.setup();
  render(
    <UserMenu
      user={user}
      onSignOut={async () => ({ ok: false, message: "Network unavailable." })}
    />,
  );
  await keyboard.click(screen.getByRole("button", { name: "User menu" }));
  await keyboard.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Network unavailable.");
  expect(navigation.replace).not.toHaveBeenCalled();
});

test("Page title appears once in the top bar and updates on page changes", () => {
  const view = render(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Home" />
      <p>Content</p>
    </AppShell>,
  );
  expect(
    within(screen.getByRole("banner")).getByRole("heading", { level: 1, name: "Home" }),
  ).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(document.title).toBe("Home | Arslanlı CRM");
  view.rerender(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Settings" />
    </AppShell>,
  );
  expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeTruthy();
  expect(document.title).toBe("Settings | Arslanlı CRM");
});

test("Rail hiding and reopening transfer focus to the available control", async () => {
  const keyboard = userEvent.setup();
  render(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Home" />
    </AppShell>,
  );
  const hide = screen.getByRole("button", { name: "Hide Menu" });
  await keyboard.click(hide);
  // On a wide page the icons stay.
  expect(screen.getByLabelText("Navigation rail").className).toContain("w-16");
  const workqueue = screen.getByRole("link", { name: "Workqueue" });
  expect(workqueue).toBeTruthy();
  await keyboard.hover(workqueue);
  expect(await screen.findByRole("tooltip", { name: "Workqueue" })).toBeTruthy();
  const show = screen.getByRole("button", { name: "Show Menu" });
  await waitFor(() => expect(document.activeElement).toBe(show));
  await keyboard.keyboard("{Enter}");
  expect(screen.getByLabelText("Navigation rail").className).not.toContain("w-16");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hide Menu" })),
  );
});

test("Mobile rail starts hidden and changes with viewport width", () => {
  let onChange: (() => void) | undefined;
  const media = {
    matches: false,
    addEventListener: vi.fn((_: string, fn: () => void) => {
      onChange = fn;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => media);
  const view = render(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Home" />
    </AppShell>,
  );
  expect(screen.getByLabelText("Navigation rail").className).toContain("hidden");
  view.unmount();
  expect(media.removeEventListener).toHaveBeenCalledWith("change", onChange);
});

test("Task routes and in-page tasks fold the desktop rail until the task ends", async () => {
  function Content({ creating }: { creating: boolean }) {
    useTaskRail(creating);
    return <PageTitle title="Reports" />;
  }
  const shell = (creating = false) => (
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <Content creating={creating} />
    </AppShell>
  );
  const view = render(shell());
  const rail = screen.getByLabelText("Navigation rail");
  expect(rail.className).toContain("shell-rail-expanded");

  for (const path of ["/tab/Leads/import", "/tab/Reports/example-report/edit"]) {
    navigation.path = `/crm/example${path}`;
    view.rerender(shell());
    expect(rail.className).toContain("w-16");
    expect(rail.hasAttribute("data-rail-motion")).toBe(false);
    navigation.path = "/crm/example/tab/Reports";
    view.rerender(shell());
    expect(rail.className).toContain("shell-rail-expanded");
  }

  await userEvent.click(screen.getByRole("button", { name: "Hide Menu" }));
  view.rerender(shell(true));
  expect(rail.className).toContain("w-16");
  view.rerender(shell());
  expect(rail.className).toContain("w-16");
  expect(screen.getByRole("button", { name: "Show Menu" })).toBeTruthy();
});

/** The row inside its group; "Frequently Used" repeats the pages opened most above it. */
function groupedLink(name: string): HTMLElement {
  return screen.getAllByRole("link", { name }).at(-1) as HTMLElement;
}

test("Settings navigation links to Users and marks nothing else", () => {
  navigation.path = "/crm/example/settings/users";
  render(<SettingsNavigation orgSlug="example" />);
  const members = groupedLink("Users");
  expect(members.getAttribute("href")).toBe("/crm/example/settings/users");
  expect(members.getAttribute("aria-current")).toBe("page");
  expect(groupedLink("Personal Settings").getAttribute("aria-current")).toBeNull();
});

test("Settings navigation moves the current marker to the group entry for the new page", () => {
  navigation.path = "/crm/example/settings/users";
  const view = render(<SettingsNavigation orgSlug="example" />);

  const members = groupedLink("Users");
  const company = groupedLink("Company Settings");
  expect(members.getAttribute("aria-current")).toBe("page");
  expect(company.getAttribute("aria-current")).toBeNull();
  expect(classes(company).has("data-hovered:bg-surface-hover")).toBe(true);
  for (const link of [members, company]) expect(classes(link).has("settings-nav-row")).toBe(true);

  navigation.path = "/crm/example/settings/holidays";
  view.rerender(<SettingsNavigation orgSlug="example" />);
  expect(groupedLink("Company Settings").getAttribute("aria-current")).toBe("page");
  expect(groupedLink("Users").getAttribute("aria-current")).toBeNull();
});

test("PageHeader supplies description and actions without repeating a title", () => {
  const view = render(
    <PageHeader description="Organization details." actions={<Button>Invite member</Button>} />,
  );
  expect(screen.getByText("Organization details.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Invite member" })).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
  view.rerender(<PageHeader />);
  expect(view.container.textContent).toBe("");
});

test("Skip to content transfers focus to the main landmark", async () => {
  const keyboard = userEvent.setup();
  render(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Home" />
    </AppShell>,
  );
  await keyboard.tab();
  const skip = screen.getByRole("link", { name: "Skip to content" });
  expect(document.activeElement).toBe(skip);
  await keyboard.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("Settings navigation shows the groups and entries of the settings home", () => {
  navigation.path = "/crm/example/settings/users";
  const side = render(<SettingsNavigation orgSlug="example" />);
  const entries = (root: HTMLElement) =>
    [...root.querySelectorAll("a[href*='/settings/'], span[title]")].map((entry) => [
      entry.textContent?.replace("✨", ""),
      entry.getAttribute("href") ?? entry.getAttribute("title"),
    ]);
  const categories = [
    ...side.container.querySelectorAll<HTMLElement>("[data-settings-nav-group]"),
  ].filter((group) => group.dataset.settingsNavGroup !== "frequentlyUsed");
  const menu = categories.flatMap(entries);
  const groups = categories.map((group) => group.querySelector("button")?.textContent);
  side.unmount();
  const home = render(<SetupScreen orgSlug="example" />);
  expect(menu).toEqual(entries(home.container));
  expect(groups).toEqual([...home.container.querySelectorAll("h2")].map((one) => one.textContent));
  expect(menu.length).toBeGreaterThan(70);
});

test("the settings header keeps a screen-reader title and the home page keeps its back link", () => {
  navigation.path = "/crm/example/settings/profiles";
  const app = () => (
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Settings" />
    </AppShell>
  );
  const view = render(app());
  const header = within(screen.getByRole("banner"));
  expect(classes(header.getByRole("heading", { name: "Settings", level: 1 })).has("sr-only")).toBe(
    true,
  );
  expect(header.queryByRole("link", { name: "Back to Setup" })).toBeNull();

  navigation.path = "/crm/example/settings";
  view.rerender(app());
  expect(classes(header.getByRole("heading", { name: "Settings", level: 1 })).has("sr-only")).toBe(
    false,
  );
  expect(header.getByRole("link", { name: "Back to CRM" })).toBeTruthy();
});

test.each([
  ["/profiles", true],
  ["/modules/Leads/fields", true],
  ["/macro", true],
  ["", false],
  ["/canvas/design", false],
  ["/webforms/form/embed", false],
  ["/webforms/help", true],
])("settings route %s receives the expected frame", (suffix, framed) => {
  navigation.path = `/crm/example/settings${suffix}`;
  render(
    <SettingsLayoutClient orgSlug="example">
      <h2>Example settings content</h2>
    </SettingsLayoutClient>,
  );
  const content = screen.getByRole("heading", { name: "Example settings content" });
  expect(Boolean(content.closest(".settings-card"))).toBe(framed);
  expect(Boolean(screen.queryByRole("navigation", { name: "Settings navigation" }))).toBe(framed);
});

test("Settings navigation searches, collapses groups and lists the pages opened most", async () => {
  resetPreferenceStoreForTests();
  const user = userEvent.setup();
  navigation.path = "/crm/example/settings/users";
  render(<SettingsNavigation orgSlug="example" />);

  const frequent = (await screen.findByRole("button", { name: "Frequently Used" })).parentElement;
  expect([...(frequent?.querySelectorAll("a") ?? [])].map((link) => link.textContent)).toEqual([
    "Modules",
    "Users",
    "Profiles",
    "Email",
    "Rules",
  ]);
  expect(frequent?.querySelector('[aria-current="page"]')?.textContent).toBe("Users");

  const general = screen.getByRole("button", { name: "General" });
  await user.click(general);
  expect(general.getAttribute("aria-expanded")).toBe("false");
  expect(general.parentElement?.querySelector("[inert]")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Company Settings" })).toBeNull();

  // A tab is found under its own name, with the entry it belongs to.
  const search = screen.getByRole("searchbox", { name: "Search" });
  await user.type(search, "holid");
  expect(screen.getByRole("link", { name: /^Holidays/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Webforms" })).toBeNull();
  await user.clear(search);
  await user.type(search, "fatura yok böyle");
  expect(screen.getByText("No settings match your search.")).toBeTruthy();
  resetPreferenceStoreForTests();
});

test("Settings navigation has the entries of an app only while it is installed", async () => {
  resetPreferenceStoreForTests();
  navigation.path = "/crm/example/settings/users";
  const show = (closedApps: string[]) =>
    render(
      <PermissionsProvider
        permissions={
          {
            ...{ profile: { kind: "administrator" }, modules: {}, tools: {}, features: {} },
            ...{ admin: { managePartners: true }, closedApps },
          } as unknown as ClientPermissions
        }
      >
        <SettingsNavigation orgSlug="example" />
      </PermissionsProvider>,
    );
  show([]);
  await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "partner com");
  expect(screen.getByRole("link", { name: /Partner Commissions/ }).getAttribute("href")).toBe(
    "/crm/example/partner-commissions",
  );
  cleanup();
  show(["prm"]);
  expect(screen.queryByRole("button", { name: "PRM" })).toBeNull();
  resetPreferenceStoreForTests();
});

test("Settings navigation adds to the stored visit counts after hydrating a page", async () => {
  const key = "crm:pref:example:u1:settings.navigation.visits";
  localStorage.setItem(key, JSON.stringify(JSON.stringify({ "company-details": 2 })));
  navigation.path = "/crm/example/settings/users";
  const tree = (
    <PreferenceProvider orgSlug="example" userId="u1">
      <SettingsNavigation orgSlug="example" />
    </PreferenceProvider>
  );
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(tree);
  const root = await act(async () => hydrateRoot(container, tree));
  await waitFor(() =>
    expect(JSON.parse(JSON.parse(localStorage.getItem(key) ?? '"{}"') as string)).toEqual({
      "company-details": 2,
      users: 1,
    }),
  );
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(key);
});
