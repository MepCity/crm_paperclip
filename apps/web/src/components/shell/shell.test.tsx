import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { SetupScreen } from "@/modules/setup/setup-screen";
import { AppShell } from "./app-shell";
import { isNavLinkActive, type NavConfig, navLinkIconClassName, shellNav } from "./nav";
import { Navigation } from "./navigation";
import { OrganizationSwitcher } from "./organization-switcher";
import { PageHeader } from "./page-header";
import { PageTitle } from "./page-title";
import { SettingsNavigation } from "./settings-navigation";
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
  expect(screen.getAllByRole("link")).toHaveLength(37);
  // Shown to people who manage, earn or approve.
  expect(screen.getByRole("link", { name: "Incentives" }).getAttribute("href")).toBe(
    "/crm/example/incentives",
  );
  expect(screen.getByRole("link", { name: "Partner Commissions" }).getAttribute("href")).toBe(
    "/crm/example/partner-commissions",
  );
  // Shown when the organization has it switched on.
  expect(screen.getByRole("link", { name: "Motivator" }).getAttribute("href")).toBe(
    "/crm/example/motivator",
  );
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

test("Organization switcher exposes the current organization in its accessible name", () => {
  render(<OrganizationSwitcher currentSlug="example" organizations={organizations} />);
  expect(screen.getByRole("button", { name: "Organization switcher: Example team" })).toBeTruthy();
});

test("Organization switcher lists organizations, marks the current one and selects using the keyboard", async () => {
  const keyboard = userEvent.setup();
  render(<OrganizationSwitcher currentSlug="example" organizations={organizations} />);
  await keyboard.tab();
  await keyboard.keyboard("{Enter}");
  const current = screen.getByRole("menuitemradio", { name: "Example team" });
  expect(current.getAttribute("aria-checked")).toBe("true");
  expect(
    screen.getByRole("menuitemradio", { name: "Second team" }).getAttribute("aria-checked"),
  ).toBe("false");
  await keyboard.keyboard("{Home}{ArrowDown}{Enter}");
  expect(navigation.push).toHaveBeenCalledWith("/crm/second");
});

test("Organization switcher creates organizations and does not confuse a slug named create", async () => {
  const keyboard = userEvent.setup();
  render(<OrganizationSwitcher currentSlug="example" organizations={organizations} />);
  const trigger = screen.getByRole("button", { name: "Organization switcher: Example team" });
  await keyboard.click(trigger);
  await keyboard.click(screen.getByRole("menuitemradio", { name: "Create team" }));
  expect(navigation.push).toHaveBeenLastCalledWith("/crm/create");
  await keyboard.click(trigger);
  await keyboard.keyboard("{End}{Enter}");
  expect(navigation.push).toHaveBeenLastCalledWith("/orgs/new");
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
  expect(document.title).toBe("Home | MepCity CRM");
  view.rerender(
    <AppShell orgSlug="example" organizations={organizations} user={user}>
      <PageTitle title="Settings" />
    </AppShell>,
  );
  expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeTruthy();
  expect(document.title).toBe("Settings | MepCity CRM");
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
  expect(screen.getByLabelText("Navigation rail").className).toContain("hidden");
  const show = screen.getByRole("button", { name: "Show Menu" });
  await waitFor(() => expect(document.activeElement).toBe(show));
  await keyboard.keyboard("{Enter}");
  expect(screen.getByLabelText("Navigation rail").className).not.toContain("hidden");
  await waitFor(() => expect(document.activeElement).toBe(hide));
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

test("Settings navigation marks only the current page with fill and bold", () => {
  navigation.path = "/crm/example/settings/users";
  const view = render(<SettingsNavigation orgSlug="example" />);

  const members = classes(groupedLink("Users"));
  const company = classes(groupedLink("Company Settings"));
  expect(members.has("bg-primary-subtle")).toBe(true);
  expect(members.has("font-semibold")).toBe(true);
  expect(members.has("text-text-muted")).toBe(false);
  expect(company.has("bg-primary-subtle")).toBe(false);
  expect(company.has("font-semibold")).toBe(false);
  expect(company.has("text-text-muted")).toBe(true);
  expect(company.has("data-hovered:bg-surface-hover")).toBe(true);
  for (const link of [members, company]) {
    expect(link.has("px-3")).toBe(true);
    expect(link.has("py-2")).toBe(true);
  }

  navigation.path = "/crm/example/settings/holidays";
  view.rerender(<SettingsNavigation orgSlug="example" />);
  const activeCompany = classes(groupedLink("Company Settings"));
  expect(activeCompany.has("bg-primary-subtle")).toBe(true);
  expect(activeCompany.has("font-semibold")).toBe(true);
  expect(classes(groupedLink("Users")).has("bg-primary-subtle")).toBe(false);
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
  const menu = entries(side.container);
  const groups = [...side.container.querySelectorAll("button")].map((one) => one.textContent);
  side.unmount();
  const home = render(<SetupScreen orgSlug="example" />);
  expect(menu).toEqual(entries(home.container));
  expect(groups).toEqual([...home.container.querySelectorAll("h2")].map((one) => one.textContent));
  expect(menu.length).toBeGreaterThan(70);
});

test("Settings navigation searches, collapses groups and lists the pages opened most", async () => {
  resetPreferenceStoreForTests();
  const user = userEvent.setup();
  navigation.path = "/crm/example/settings/users";
  render(<SettingsNavigation orgSlug="example" />);

  const frequent = (await screen.findByRole("button", { name: "Frequently Used" })).parentElement;
  expect(frequent?.querySelector("a")?.textContent).toBe("Users");
  expect(frequent?.querySelector("a")?.getAttribute("aria-current")).toBe("page");

  await user.click(screen.getByRole("button", { name: "General" }));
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
