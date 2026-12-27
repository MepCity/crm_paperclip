// @vitest-environment jsdom

import { addDays, zonedDay } from "@crm/core/format";
import {
  HOME_ACTIVITIES,
  type PersonalHome as Home,
  type HomeComponent,
  type HomePage,
} from "@crm/core/home-pages/model";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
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
  orderClassicHome: vi.fn(),
  rememberHomeList: vi.fn(),
  rememberHomeActivities: vi.fn(),
  reorderHomePage: vi.fn(),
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
  orderClassicHome: mocks.orderClassicHome,
  rememberHomeList: mocks.rememberHomeList,
  rememberHomeActivities: mocks.rememberHomeActivities,
}));
vi.mock("@/modules/home-pages/actions", () => ({
  saveHomePage: mocks.saveHomePage,
  reorderHomePage: mocks.reorderHomePage,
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
  revision: 2,
  activities: HOME_ACTIVITIES,
  lists: {},
  ...patch,
});
const may = (customizeHome: boolean) =>
  ({
    profile: { kind: "standard" },
    admin: { customizeHome },
    modules: {},
  }) as unknown as ClientPermissions;
const show = (value: Home, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <PermissionsProvider permissions={may(false)}>
        <PersonalHome orgSlug="acme" userName="Ada" home={value} />
      </PermissionsProvider>
    </LanguageProvider>,
  );

describe("the home page of a person", () => {
  it("shows the logo of the company next to the greeting", () => {
    render(
      <PermissionsProvider permissions={may(false)}>
        <PersonalHome
          orgSlug="acme"
          userName="Ada"
          home={home({})}
          logo={{ version: "7", company: "Acme" }}
        />
      </PermissionsProvider>,
    );
    expect(screen.getByAltText("Logo of Acme").getAttribute("src")).toContain("org=acme&v=7");
  });

  it("shows the setup introduction only where it is a page of its own", async () => {
    show(home({ current: { id: "start", components: [] } }));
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
    expect(screen.getByText("Welcome Ada")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Home page: Sales floor" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "Ada's Home Page" }));
    expect(mocks.chooseHomePage).toHaveBeenCalledWith("acme", "own");
  });

  it("draws a missing number as empty and names the time before in short", async () => {
    const range = { from: "2026-11-01", to: "2026-11-30" };
    const dashboard = (id: string, amount: number | null): HomeResults[string] =>
      ({
        ...{ state: "dashboard", dashboardId: null, period: null },
        component: { id, type: "kpi", title: id, module: "Deals", period: "this_month" },
        result: {
          ...{ state: "ready", measure: { fn: "count" }, amount, points: [], range },
          previous: { amount: 121, range },
        },
      }) as unknown as HomeResults[string];
    results = { deals: dashboard("deals", 139), revenue: dashboard("revenue", null) };
    const components = ["deals", "revenue"].map(
      (id): HomeComponent => ({
        ...{ id, kind: "dashboard", title: id, dashboardId: "d", componentId: id },
        ...{ width: 3, height: 1 },
      }),
    );
    show(home({ current: { id: "built", components } }), "tr");
    const deals = await screen.findByRole("region", { name: "deals" });
    expect(await within(deals).findByText("Geçen Ay: 121")).toBeTruthy();
    const revenue = screen.getByRole("region", { name: "revenue" });
    expect(within(revenue).queryByText("—")).toBeNull();
    expect(within(revenue).queryByText(/Geçen Ay/)).toBeNull();

    // Big number is left aligned with change percent beside it, and empty card has tray + sr-only label.
    const kpiValue = within(deals).getByRole("img", { name: /deals: 139/ });
    const kpiRow = kpiValue.parentElement as HTMLElement;
    expect(kpiRow.className).toContain("items-baseline");
    expect(kpiRow.textContent).toContain("%");
    expect(kpiRow.parentElement?.className).toContain("items-start");

    const empty = within(revenue).getByTestId("empty-illustration");
    expect(empty.querySelector("svg")).toBeTruthy();
    const srText = within(empty).getByText("Kullanılabilir veri yok");
    expect(srText.className).toContain("sr-only");

    const refresh = within(deals).getByRole("button", { name: "Yenile: deals" });
    expect(refresh.className).toContain("opacity-0");
    expect(refresh.className).toContain("group-hover/card:opacity-100");
    expect(refresh.className).toContain("group-focus-within/card:opacity-100");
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
      ...{
        id: "sample-report-61",
        name: "Email and Activities Analytics Report",
        description: "",
        module: "Calls",
      },
      ...{ relations: [], systemReport: true, fixed: true, columns: [], grouping: [] },
      ...{ aggregates: [], rows: [], rowCount: 0, groups: [], totals: [], ownerNames: {} },
      ...{ currency: null, timeZone: "UTC", notes: [], chart: null },
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    results = { old: { state: "report", table } };
    show(home({ current: { id: "built", components: [report] } }), "tr");
    expect(
      await screen.findByRole("region", { name: "E-posta ve Faaliyetler Analitik Raporu" }),
    ).toBeTruthy();
    // A name somebody gave it stands in every language.
    cleanup();
    results = { old: { state: "report", table: { ...table, name: "Our mails" } } };
    show(home({ current: { id: "built", components: [report] } }), "tr");
    expect(await screen.findByRole("region", { name: "Our mails" })).toBeTruthy();
  });

  it("lets people arrange their own page", async () => {
    choices = { ...emptyChoices, kiosks: [{ id: "p1", title: "Visit" }] };
    results = {};
    show(home({ current: { id: "own", components: [text, links] } }));
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Component" }));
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

describe("the open activities of a person", () => {
  const field = (apiName: string, dataType: string) =>
    ({ apiName, label: apiName, dataType }) as unknown as FieldDefinition;
  const activity = (id: string, day: string, late: boolean, allDay = true) => ({
    kind: "tasks" as const,
    id,
    at: Date.parse(day),
    late,
    allDay,
  });
  const list: HomeComponent = {
    id: "a",
    kind: "activities",
    title: "",
    width: 12,
    height: 3,
  };

  it("sets the overdue ones apart, tells their details and remembers the choices", async () => {
    mocks.rememberHomeActivities.mockResolvedValue({ status: "success" });
    const row = (id: string, name: string) => ({
      id,
      values: [name, "2026-12-20", "High"],
      currencies: [],
    });
    results = {
      a: {
        state: "activities",
        lists: [
          {
            id: "tasks",
            table: {
              id: "",
              name: "",
              description: "",
              module: "Tasks",
              relations: [],
              systemReport: true,
              columns: [
                { label: "Subject", field: field("Subject", "text") },
                { label: "Due Date", field: field("Due_Date", "date") },
                { label: "Priority", field: field("Priority", "text") },
              ],
              grouping: [],
              aggregates: [],
              rows: [row("1", "Late one"), row("2", "Timed one"), row("3", "Whole day")],
              rowCount: 3,
              groups: [],
              totals: [],
              ownerNames: {},
              currency: null,
              timeZone: "UTC",
              notes: [],
              chart: null,
              updatedAt: "2026-12-24T00:00:00Z",
            },
          },
        ],
        items: [
          activity("1", "2026-12-20T12:00:00Z", true),
          activity("2", "2026-12-25T09:00:00Z", false, false),
          activity("3", "2026-12-26T12:00:00Z", false),
        ],
        cut: true,
        access: {},
      },
    };
    show(home({ current: { id: "classic", components: [list] } }));
    const lines = async () => {
      await screen.findByRole("table");
      return screen
        .getAllByRole("row")
        .slice(1)
        .map((line) => line.querySelector("a")?.textContent ?? line.textContent);
    };
    expect(await lines()).toEqual(["Overdue", "Late one", "Upcoming", "Timed one", "Whole day"]);
    expect(screen.getAllByText("High")).toHaveLength(3);
    expect(screen.getByText("Only the first 100 of each kind are listed.")).toBeTruthy();
    const prefer = async (name: string) => {
      await userEvent.click(screen.getByRole("button", { name: "Preferences" }));
      await userEvent.click(await screen.findByRole("menuitemcheckbox", { name }));
      await userEvent.keyboard("{Escape}");
    };
    await prefer("Show upcoming all-day activities at the top");
    await prefer("Show overdue activities at the bottom");
    expect(await lines()).toEqual(["Upcoming", "Whole day", "Timed one", "Overdue", "Late one"]);
    await prefer("Hide overdue activities");
    expect(await lines()).toEqual(["Upcoming", "Whole day", "Timed one"]);
    // Every row has its buttons; those of a task complete, edit and delete it.
    await userEvent.click(screen.getByRole("button", { name: "More options: Whole day" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Edit",
      "Delete",
    ]);
    await userEvent.keyboard("{Escape}");
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Activity period" }),
      "My open activities this week",
    );
    expect(mocks.rememberHomeActivities).toHaveBeenLastCalledWith("acme", {
      period: "this-week",
      hideOverdue: true,
      overdueLast: true,
      allDayFirst: true,
      columns: {},
    });
    await waitFor(() =>
      expect(mocks.apiFetch).toHaveBeenLastCalledWith(
        "acme",
        "/crm/v2.2/home_components",
        expect.objectContaining({
          body: { components: [list], period: "this-week", columns: {}, lists: {} },
        }),
      ),
    );
  });
});

describe("a list on the home page", () => {
  const tasks: HomeComponent = {
    id: "openTasks",
    kind: "view",
    title: "",
    module: "Tasks",
    viewId: "my-open-tasks",
    width: 6,
    height: 3,
  };
  const page = (names: string[], number: number, count = 12) => ({
    openTasks: {
      state: "records" as const,
      viewId: "my-open-tasks",
      name: "My Open Tasks",
      systemDefined: true,
      page: number,
      perPage: 10,
      nameField: "Subject",
      done: [],
      sortable: [{ apiName: "Subject", label: "Subject" }],
      access: { t2: "read" as const },
      table: {
        id: "",
        name: "",
        description: "",
        module: "Tasks",
        relations: [],
        systemReport: true,
        columns: [
          {
            label: "Subject",
            field: { apiName: "Subject", label: "Subject", dataType: "text" } as FieldDefinition,
          },
        ],
        grouping: [],
        aggregates: [],
        rows: names.map((name, index) => ({ id: `t${index + 1}`, values: [name] })),
        rowCount: count,
        groups: [],
        totals: [],
        ownerNames: {},
        currency: null,
        timeZone: "UTC",
        notes: [],
        chart: null,
        updatedAt: "2026-12-24T00:00:00Z",
      },
    },
  });
  const looks = () =>
    mocks.apiFetch.mock.calls
      .filter(([, path]) => path.endsWith("home_components"))
      .map(([, , options]) => options.body.list)
      .filter(Boolean);

  it("is paged and sorted by itself", async () => {
    results = page(["First", "Second"], 1);
    show(home({ current: { id: "own", components: [tasks] } }));
    expect(await screen.findByRole("link", { name: "First" })).toBeTruthy();
    expect(screen.getByText("Total Records").textContent).toContain("12");
    results = page(["Eleventh"], 2);
    await userEvent.click(screen.getByRole("button", { name: /^Next page/ }));
    expect(await screen.findByRole("link", { name: "Eleventh" })).toBeTruthy();
    expect(looks()).toEqual([{ page: 2, sort: null }]);
    await userEvent.click(screen.getByRole("button", { name: "Sort" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /Sort By/ }));
    await userEvent.click(await screen.findByRole("option", { name: "Subject" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(looks().at(-1)).toEqual({ page: 1, sort: { field: "Subject", order: "asc" } }),
    );
    expect(screen.getByRole("columnheader", { name: "Subject" }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
  });

  it("keeps its columns when it is empty", async () => {
    results = page([], 1, 0);
    show(home({ current: { id: "own", components: [tasks] } }));
    expect(await screen.findByText("No Tasks found.")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Subject" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Next page/ })).toBeNull();
  });

  it("offers to edit and complete only what the person may change", async () => {
    results = page(["Mine", "Shared"], 1, 2);
    show(home({ current: { id: "own", components: [tasks] } }));
    await userEvent.click(await screen.findByRole("button", { name: "Edit: Mine" }));
    expect(mocks.push).toHaveBeenCalledWith("/crm/acme/tab/Tasks/t1/edit");
    expect(screen.getByRole("button", { name: "Mark as Completed: Mine" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Shared$/ })).toBeNull();
  });
});

describe("the task list of the classic page", () => {
  const tasks: HomeComponent = {
    id: "openTasks",
    kind: "view",
    title: "",
    module: "Tasks",
    viewId: "my-open-tasks",
    width: 6,
    height: 3,
  };
  const field = (apiName: string, dataType: string) => ({
    label: apiName,
    field: { apiName, label: apiName, dataType } as FieldDefinition,
  });
  const day = (offset: number, timeZone = DEFAULT_FORMAT.timeZone) =>
    addDays(zonedDay(Date.now(), timeZone), offset);
  const listed = (days: string[]): HomeResults => ({
    openTasks: {
      state: "records",
      viewId: "my-open-tasks",
      name: "My Open Tasks",
      systemDefined: true,
      page: 1,
      perPage: 10,
      nameField: "Subject",
      done: [],
      sortable: [],
      access: {},
      table: {
        id: "",
        name: "",
        description: "",
        module: "Tasks",
        relations: [],
        systemReport: true,
        columns: [field("Due_Date", "date"), field("Subject", "text")],
        grouping: [],
        aggregates: [],
        rows: days.map((value, index) => ({ id: `t${index}`, values: [value, `Task ${index}`] })),
        rowCount: days.length,
        groups: [],
        totals: [],
        ownerNames: {},
        currency: null,
        timeZone: "UTC",
        notes: [],
        chart: null,
        updatedAt: "2026-12-24T00:00:00Z",
      },
    },
  });
  const classic = (patch: Partial<Home> = {}) =>
    home({ current: { id: "classic", components: [tasks] }, ...patch });
  beforeEach(() => mocks.rememberHomeList.mockResolvedValue({ status: "success" }));
  afterEach(() => void vi.useRealTimers());

  it("says how near a task is, in both languages", async () => {
    // Held, or once a year "3 days late" is also a DEC 22.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T09:00:00Z") });
    results = listed([day(0), day(-3), "2099-12-22"]);
    const english = show(classic());
    expect(await screen.findByText("TODAY")).toBeTruthy();
    expect(screen.getByText("3 days late")).toBeTruthy();
    expect(screen.getByText("DEC 22")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Task 0" })).toBeTruthy();
    english.unmount();
    show(classic(), "tr");
    expect(await screen.findByText("BUGÜN")).toBeTruthy();
    expect(screen.getByText("3 gün gecikti")).toBeTruthy();
    expect(screen.getByText("ARA 22")).toBeTruthy();
  });

  it.each([
    ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11"],
    ["America/Los_Angeles", "2026-11-10T23:30:00Z", "2026-11-10"],
    ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10"],
  ])("counts the days by the clock of the person: %s at %s", async (timeZone, now, today) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    expect(day(0, timeZone)).toBe(today);
    results = listed([today, addDays(today, -1), addDays(today, -3)]);
    render(
      <FormatProvider format={{ ...DEFAULT_FORMAT, timeZone }}>
        <PermissionsProvider permissions={may(false)}>
          <PersonalHome orgSlug="acme" userName="Ada" home={classic()} />
        </PermissionsProvider>
      </FormatProvider>,
    );
    expect(await screen.findByText("TODAY")).toBeTruthy();
    expect(screen.getByText("3 days late")).toBeTruthy();
  });

  it("shows another view and remembers it", async () => {
    results = listed([day(0)]);
    show(classic({ lists: { openTasks: { columns: ["Subject"], perPage: 20 } } }), "tr");
    await userEvent.click(
      await screen.findByRole("button", { name: "Görünümü seç: Açık Görevlerim" }),
    );
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Açık Görevlerim",
      "Görevlerim",
      "Bugünkü + Süresi Geçmiş Görevlerim",
      "Bugünkü Görevlerim",
      "Kapalı Görevlerim",
      "Sonraki 7 Gün + Süresi Geçmiş Görevlerim",
      "Süresi Geçmiş Görevlerim",
      "Yarınki Görevlerim",
    ]);
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Yarınki Görevlerim" }));
    expect(mocks.rememberHomeList).toHaveBeenCalledWith("acme", "classic", "openTasks", {
      perPage: 20,
      view: "my-tomorrow-s-tasks",
    });
    await waitFor(() =>
      expect(mocks.apiFetch.mock.calls.at(-1)?.[2].body.components[0].viewId).toBe(
        "my-tomorrow-s-tasks",
      ),
    );
    expect(screen.getByRole("button", { name: "Görünümü seç: Yarınki Görevlerim" })).toBeTruthy();
  });

  it("keeps page size, text mode and widths, and says when it could not", async () => {
    results = listed([day(0)]);
    show(classic({ lists: { openTasks: { widths: { Subject: 200 } } } }));
    const settings = async () =>
      userEvent.click(await screen.findByRole("button", { name: "View Settings" }));
    await settings();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Reset Column Size" }));
    expect(mocks.rememberHomeList).toHaveBeenLastCalledWith("acme", "classic", "openTasks", {
      widths: {},
    });
    mocks.rememberHomeList.mockRejectedValue(new Error("offline"));
    await settings();
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Records Per Page/ }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "50" }));
    expect(mocks.rememberHomeList).toHaveBeenLastCalledWith("acme", "classic", "openTasks", {
      widths: {},
      perPage: 50,
    });
    expect(await screen.findByText("The choice could not be saved.")).toBeTruthy();
    expect(mocks.apiFetch.mock.calls.at(-1)?.[2].body.lists).toEqual({
      openTasks: { perPage: 50 },
    });
  });

  it("has a plain date and title on the person's own page", async () => {
    results = listed(["2099-12-22"]);
    show(home({ current: { id: "own", components: [tasks] } }));
    expect(await screen.findByRole("link", { name: "Task 0" })).toBeTruthy();
    expect(screen.queryByText("DEC 22")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Choose the view/ })).toBeNull();
    expect(screen.getByRole("button", { name: "View Settings" })).toBeTruthy();
  });
});

describe("the menu of the home page", () => {
  it("puts the classic page in order for the person alone", async () => {
    mocks.orderClassicHome.mockResolvedValue({ status: "success" });
    show(home({ current: { id: "classic", components: [text, links] } }));
    await open("Reorder");
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Move Handy up" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save order" }));
    await waitFor(() =>
      expect(mocks.orderClassicHome).toHaveBeenCalledWith("acme", ["links", "note"]),
    );
  });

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
    await open("Add Component");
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
      "View in Full Screen",
    ]);
    await userEvent.click(screen.getByRole("menuitem", { name: "View in Full Screen" }));
    expect(screen.getByTestId("home-canvas").className).toContain("fixed");
    await userEvent.click(screen.getByRole("button", { name: "Leave full screen" }));
    expect(screen.getByTestId("home-canvas").className).not.toContain("fixed");
  });
});

describe("shared home pages for people who customize them", () => {
  const manager = home({
    pages: [
      { id: "classic", name: null },
      { id: "own", name: null },
      { id: "manager", name: null },
    ],
    current: { id: "manager", components: [text, links] },
  });
  const admin = () =>
    render(
      <PermissionsProvider permissions={may(true)}>
        <PersonalHome orgSlug="acme" userName="Ada" home={manager} />
      </PermissionsProvider>,
    );

  it("offers the pages in order and the way to customize them", async () => {
    admin();
    await userEvent.click(screen.getByRole("button", { name: "Home page: Manager's Home" }));
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Classic View",
      "Ada's Home Page",
      "Manager's Home",
      "Customize Home Page",
    ]);
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Customize Home Page" }));
    expect(mocks.push).toHaveBeenCalledWith("/crm/acme/settings/home-customization");
    expect(mocks.chooseHomePage).not.toHaveBeenCalled();
  });

  it("adds to the manager's page in its editor and reorders it for everybody", async () => {
    mocks.reorderHomePage.mockResolvedValue({ status: "success" });
    admin();
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Component" }));
    expect(mocks.push).toHaveBeenCalledWith("/crm/acme/settings/home-customization/manager");
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Reorder" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Move Handy up" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save order" }));
    await waitFor(() =>
      expect(mocks.reorderHomePage).toHaveBeenCalledWith("acme", "manager", ["links", "note"]),
    );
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

describe("home page visual layout, comparison table and card loader", () => {
  it("renders heading row logo box, welcome typography, 200px white switcher, white ellipsis box and borderless 6px cards with 12px gaps", async () => {
    const range = { from: "2026-11-01", to: "2026-11-30" };
    results = {
      deals: {
        state: "dashboard",
        dashboardId: null,
        period: null,
        component: {
          id: "deals",
          type: "kpi",
          title: "dealsCreatedThisMonth",
          module: "Deals",
          period: "this_month",
        },
        result: {
          state: "ready",
          measure: { fn: "count" },
          amount: 12,
          points: [],
          range,
          previous: { amount: 0, range },
        },
      } as unknown as HomeResults[string],
    };
    const components: HomeComponent[] = [
      {
        id: "deals",
        kind: "dashboard",
        title: "",
        dashboardId: "d",
        componentId: "deals",
        width: 3,
        height: 1,
      },
    ];
    render(
      <LanguageProvider language="tr">
        <PermissionsProvider permissions={may(false)}>
          <PersonalHome
            orgSlug="acme"
            userName="Ada"
            home={home({ current: { id: "built", components } })}
            logo={{ version: "1", company: "Acme" }}
          />
        </PermissionsProvider>
      </LanguageProvider>,
    );

    const logoWrap = screen.getByAltText("Acme logosu").parentElement as HTMLElement;
    expect(logoWrap.className).toContain("w-(--size-home-logo-width)");
    expect(logoWrap.className).toContain("h-(--size-home-logo-height)");
    expect(logoWrap.className).toContain("bg-white");

    const welcome = screen.getByText("Hoş geldiniz Ada");
    expect(welcome.className).toContain("text-[length:var(--size-home-welcome-font)]");
    expect(welcome.className).toContain("font-semibold");

    const switcher = screen.getByRole("button", { name: "Ana sayfa: Sales floor" });
    expect(switcher.className).toContain("w-(--size-home-switcher-width)");
    expect(switcher.className).toContain("bg-surface");

    const more = screen.getByRole("button", { name: "Diğer seçenekler" });
    expect(more.className).toContain("bg-surface");

    const card = await screen.findByRole("region", { name: "Satış Fırsatları Bu Ay Oluşturuldu" });
    expect(card.className).toContain("rounded-md");
    expect(card.className.split(/\s+/)).not.toContain("border");
    expect((card.parentElement as HTMLElement).style.gap).toBe("var(--size-card-grid-gap)");

    const kpiValue = within(card).getByRole("img", { name: /12/ });
    expect(kpiValue.className).toContain("text-[length:var(--size-card-kpi-font)]");
    expect(kpiValue.className).toContain("font-semibold");
    expect(within(card).getByText("Geçen Ay: 0")).toBeTruthy();

    // Without a company logo, the logo box is omitted.
    cleanup();
    show(home({ current: { id: "built", components } }), "tr");
    expect(screen.queryByRole("img", { name: /logosu/ })).toBeNull();
  });

  it("renders four-row comparison table full width with centred headers/cells, vertical separators, 72px rows and light blue alternate rows", async () => {
    results = {
      q4: {
        state: "dashboard",
        dashboardId: null,
        period: null,
        component: {
          id: "q4",
          type: "monitor",
          title: "lastFourQuarters",
          module: "Leads",
          period: "this_year",
        },
        result: {
          state: "monitor",
          unit: "quarter",
          months: ["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"],
          ownerNames: {},
          currency: "TRY",
          lines: [
            { title: "leadsCreated", measure: { fn: "count" }, amounts: [1, 2, 3, 4] },
            { title: "dealsCreated", measure: { fn: "count" }, amounts: [5, 6, 7, 8] },
            { title: "dealsWon", measure: { fn: "count" }, amounts: [1, 1, 2, 2] },
            {
              title: "quarterRevenue",
              measure: { fn: "sum", field: "Amount" },
              amounts: [0, 0, 100, 200],
            },
          ],
        },
      } as unknown as HomeResults[string],
    };
    const components: HomeComponent[] = [
      {
        id: "q4",
        kind: "dashboard",
        title: "",
        dashboardId: "d",
        componentId: "q4",
        width: 12,
        height: 3,
      },
    ];
    show(home({ current: { id: "built", components } }), "tr");

    const card = await screen.findByRole("region", {
      name: "Son 4 Çeyrek Performansına Genel Bakış",
    });
    const table = within(card).getByRole("table");
    expect((table.parentElement as HTMLElement).className).toContain("-mx-4");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(4);
    for (const head of headers) {
      expect(head.className).toContain("text-center");
      expect(head.className).toContain("border-l");
    }
    const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
    expect(bodyRows).toHaveLength(4);
    for (const row of bodyRows) {
      expect(row.className).toContain("h-(--size-card-comparison-row-height)");
      expect(row.className).toContain("even:bg-(--color-card-table-stripe)");
      const cells = Array.from(row.querySelectorAll("td"));
      for (const cell of cells) {
        expect(cell.className).toContain("text-center");
        expect(cell.className).toContain("border-l");
      }
    }
  });

  it("shows three coloured loading bars centred in a card while loading", async () => {
    let resolveFetch!: (value: unknown) => void;
    mocks.apiFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const components: HomeComponent[] = [
      {
        id: "k",
        kind: "dashboard",
        title: "Loading card",
        dashboardId: "d",
        componentId: "k",
        width: 3,
        height: 1,
      },
    ];
    show(home({ current: { id: "built", components } }), "tr");

    const loader = await screen.findByTestId("card-loading-bars");
    expect(loader.getAttribute("role")).toBe("status");
    expect(loader.querySelectorAll(".crm-card-loader-bar")).toHaveLength(3);
    expect(within(loader).getByText("Yükleniyor…").className).toContain("sr-only");

    resolveFetch({ results: {} });
  });
});
