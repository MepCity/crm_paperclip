// @vitest-environment jsdom
import type { PersonalHome as Home, HomeComponent, HomePage } from "@crm/core/home-pages/model";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { HomePageEditor } from "@/modules/home-pages/home-page-editor";
import { HomePageList } from "@/modules/home-pages/home-page-list";
import { PersonalHome } from "./personal-home";
import type { HomeChoices, HomeResults } from "./port";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  apiFetch: vi.fn(),
  chooseHomePage: vi.fn(),
  saveOwnHomePage: vi.fn(),
  saveHomePage: vi.fn(),
  setHomePageEnabled: vi.fn(),
  deleteHomePage: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  usePathname: () => "/crm/acme",
}));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch: mocks.apiFetch,
}));
vi.mock("./actions", () => ({
  chooseHomePage: mocks.chooseHomePage,
  saveOwnHomePage: mocks.saveOwnHomePage,
}));
vi.mock("@/modules/home-pages/actions", () => ({
  saveHomePage: mocks.saveHomePage,
  setHomePageEnabled: mocks.setHomePageEnabled,
  deleteHomePage: mocks.deleteHomePage,
}));

const text: HomeComponent = {
  id: "note",
  kind: "text",
  title: "",
  html: "<b>Good morning</b>",
  width: 6,
  height: 2,
};
const kiosk: HomeComponent = {
  id: "kiosk",
  kind: "kiosk",
  title: "",
  placeId: "p1",
  width: 3,
  height: 1,
};
const links: HomeComponent = {
  id: "links",
  kind: "links",
  title: "Handy",
  links: [{ label: "Leads", url: "/crm/acme/tab/Leads" }],
  width: 3,
  height: 2,
};
const people = {
  user: [{ id: "u", name: "Ada" }],
  group: [],
  role: [{ id: "r", name: "Manager" }],
  profile: [{ id: "s", name: "Standard" }],
};
const emptyChoices: HomeChoices = { dashboards: [], modules: [], reports: [], kiosks: [] };
let results: HomeResults;
let choices: HomeChoices;

beforeEach(() => {
  results = {};
  choices = emptyChoices;
  mocks.apiFetch.mockImplementation(async (_org: string, path: string) => {
    if (path.endsWith("home_components")) return { results };
    if (path.endsWith("home_choices")) return choices;
    return { items: [] };
  });
  for (const action of [mocks.chooseHomePage, mocks.saveOwnHomePage, mocks.saveHomePage])
    action.mockResolvedValue({ status: "success" });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const home = (patch: Partial<Home>): Home => ({
  pages: [
    { id: "built", name: "Sales floor" },
    { id: "own", name: null },
    { id: "start", name: null },
  ],
  current: { id: "built", components: [text, links] },
  offersChoice: true,
  revision: 2,
  ...patch,
});
const show = (value: Home, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <PersonalHome orgSlug="acme" userName="Ada" home={value} />
    </LanguageProvider>,
  );

describe("the home page of a person", () => {
  it("is the start page without a switcher until there is a choice", async () => {
    show(home({ current: { id: "start", components: [] }, offersChoice: false }));
    expect(screen.getByTestId("home-onboarding")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Home page:/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(mocks.chooseHomePage).toHaveBeenCalledWith("acme", "own");
  });

  it("shows the components of the page and switches to another one", async () => {
    show(home({}));
    expect(screen.getByRole("region", { name: "Rich Text" }).textContent).toContain("Good morning");
    expect(screen.getByRole("link", { name: "Leads" }).getAttribute("href")).toBe(
      "/crm/acme/tab/Leads",
    );
    // Only the own page can be changed here.
    expect(screen.queryByRole("button", { name: "Customize" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Home page: Sales floor" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "My Home Page" }));
    expect(mocks.chooseHomePage).toHaveBeenCalledWith("acme", "own");
  });

  it("says why a component is empty", async () => {
    results = { kiosk: { state: "unavailable", reason: "missing" } };
    show(home({ current: { id: "built", components: [kiosk] } }), "tr");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Bu bileşen silinmiş ya da sizinle paylaşılmamış.",
    );
  });

  it("names the report that took the place of a removed ready-made one", async () => {
    const report: HomeComponent = {
      ...{ id: "old", kind: "report", title: "", reportId: "sample-report-1" },
      ...{ width: 6, height: 3 },
    };
    const table = {
      ...{ id: "sample-report-61", name: "Stored name", description: "", module: "Calls" },
      ...{ relations: [], systemReport: true, fixed: true, columns: [], grouping: [] },
      ...{ aggregates: [], rows: [], rowCount: 0, groups: [], totals: [], ownerNames: {} },
      ...{ currency: null, timeZone: "UTC", notes: [], chart: null },
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    results = { old: { state: "report", table } };
    show(home({ current: { id: "built", components: [report] } }));
    expect(
      await screen.findByRole("region", { name: "Email and Activities Analytics Report" }),
    ).toBeTruthy();
  });

  it("lets people arrange their own page", async () => {
    choices = { ...emptyChoices, kiosks: [{ id: "p1", title: "Visit" }] };
    results = {};
    show(home({ current: { id: "own", components: [text, links] } }));
    await userEvent.click(screen.getByRole("button", { name: "Customize" }));
    await userEvent.click(screen.getByRole("button", { name: "Component actions: Handy" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move earlier" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Components" }), "Kiosk");
    await userEvent.click(await screen.findByRole("button", { name: "Add Visit" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.saveOwnHomePage).toHaveBeenCalled());
    expect(mocks.saveOwnHomePage).toHaveBeenCalledWith("acme", 2, [
      links,
      text,
      { ...kiosk, id: expect.any(String) },
    ]);
  });
});

describe("the menu of the home page", () => {
  const open = async (item: string) => {
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: item }));
  };

  it("puts the own page in order without opening the editor", async () => {
    show(home({ current: { id: "own", components: [text, links] } }));
    await open("Reorder");
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Move Handy up" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.saveOwnHomePage).toHaveBeenCalledWith("acme", 2, [links, text]);
    await open("Add component");
    expect(screen.getByRole("combobox", { name: "Components" })).toBeTruthy();
  });

  it("refreshes and fills the screen, and changes no page of somebody else", async () => {
    results = { kiosk: { state: "unavailable", reason: "missing" } };
    show(home({ current: { id: "built", components: [kiosk, text] } }));
    await screen.findByRole("alert");
    const reads = () =>
      mocks.apiFetch.mock.calls.filter(([, path]) => path.endsWith("home_components")).length;
    const before = reads();
    await userEvent.click(screen.getByRole("button", { name: "Refresh all components" }));
    await waitFor(() => expect(reads()).toBe(before + 1));
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "View Full Screen",
    ]);
    await userEvent.click(screen.getByRole("menuitem", { name: "View Full Screen" }));
    expect(screen.getByTestId("home-canvas").className).toContain("fixed");
    await userEvent.click(screen.getByRole("button", { name: "Leave full screen" }));
    expect(screen.getByTestId("home-canvas").className).not.toContain("fixed");
  });
});

describe("home pages in the settings", () => {
  const page = (patch: Partial<HomePage>): HomePage => ({
    id: "built",
    name: "Sales floor",
    description: "",
    components: [text],
    subjects: [
      { kind: "role", id: "r" },
      { kind: "profile", id: "s" },
    ],
    enabled: true,
    revision: 4,
    createdBy: "u",
    createdAt: "2026-12-01T10:00:00Z",
    updatedBy: "gone",
    updatedAt: "2026-12-01T10:00:00Z",
    ...patch,
  });
  const manager = page({ id: "manager", createdAt: null, updatedAt: null, revision: 0 });

  it("lists the pages, and neither deletes nor shares the ready-made one", async () => {
    mocks.setHomePageEnabled.mockResolvedValue({ status: "success" });
    render(<HomePageList orgSlug="acme" pages={[manager, page({})]} choices={people} />);
    const [, first, second] = screen.getAllByRole("row") as HTMLElement[];
    expect(first?.textContent).toContain("Manager's Home");
    expect(within(first as HTMLElement).queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(second?.textContent).toContain("1 role, 1 profile");
    expect(second?.textContent).toContain("Former member");
    await userEvent.click(screen.getByRole("switch", { name: "Sales floor is on" }));
    expect(mocks.setHomePageEnabled).toHaveBeenCalledWith("acme", "built", false);
  });

  it("stores a new page with its people, and keeps the draft when that is refused", async () => {
    render(<HomePageEditor orgSlug="acme" choices={people} />);
    expect(screen.getByText("Drag and drop a component")).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Components" }),
      "Advanced Components",
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add Quick Links" }));
    await userEvent.type(screen.getByLabelText("Name of link 1"), "Site");
    await userEvent.type(screen.getByLabelText("Address of link 1"), "javascript:alert(1)");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("alert").textContent).toContain("valid address");
    await userEvent.clear(screen.getByLabelText("Address of link 1"));
    await userEvent.type(screen.getByLabelText("Address of link 1"), "https://site.test");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));

    await userEvent.click(screen.getByRole("button", { name: "Save and Share" }));
    const dialog = screen.getByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    await userEvent.click(within(dialog).getByRole("button", { name: "Roles" }));
    await userEvent.click(await screen.findByRole("option", { name: "Manager" }));
    await userEvent.keyboard("{Escape}");
    mocks.saveHomePage.mockResolvedValueOnce({
      status: "error",
      message: "No",
      fieldErrors: { name: ["Another home page already has this name."] },
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("already has");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/crm/acme/settings/home-customization"),
    );
    expect(mocks.saveHomePage).toHaveBeenLastCalledWith(
      "acme",
      {
        name: "Untitled Homepage",
        description: "",
        components: [
          {
            id: expect.any(String),
            kind: "links",
            title: "",
            links: [{ label: "Site", url: "https://site.test" }],
            width: 4,
            height: 2,
          },
        ],
        subjects: [{ kind: "role", id: "r" }],
      },
      undefined,
    );
  });
});
