import { buildAccessSnapshot, standardPermissions } from "@crm/core/access";
import type {
  ListViewSummary,
  ModuleApiName,
  ModuleViewsChange,
  SavedListFilter,
  ViewUserStateChange,
} from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { contactsListPageConfig } from "@/modules/contacts/list-config";
import { leadsListPageConfig } from "@/modules/leads/list-config";
import { buildLeadsFilterGroups } from "@/modules/leads/list-filters";
import { ModuleListScreen } from "./module-list-screen";

const ctx = {
  orgId: "org-1",
  orgSlug: "org-1",
  orgName: "Org",
  userId: "user-1",
  role: "admin" as const,
};

const navigation = vi.hoisted(() => ({
  push: vi.fn((href: string) => {
    const url = new URL(href, "http://test");
    navigation.params = url.searchParams;
  }),
  refresh: vi.fn(),
  params: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  useSearchParams: () => navigation.params,
  usePathname: () => "/crm/dev-admin/tab/Leads/list",
}));

function wrapper(service: ReturnType<typeof createClientRecordService>) {
  return function Provider({ children }: { children: ReactNode }) {
    return (
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <PreferenceProvider orgSlug={ctx.orgSlug} userId={ctx.userId}>
          {children}
          <ToastProvider>{null}</ToastProvider>
        </PreferenceProvider>
      </ApiProvider>
    );
  };
}

let orgId = "";
/** What the server keeps of a person's tabs and orders, across the screens of one test. */
let kept: Record<string, Partial<ListViewSummary>> = {};
let clock = 0;
function accessOf(userId: string, hidden: string[]) {
  return buildAccessSnapshot({
    orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: hidden.map((field) => ({ module: "Leads", field, access: "hidden" as const })),
    roles: [{ id: "sales", name: "Satış", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId, roleId: "sales", profileId: "p" }],
    groupMembers: [],
    defaults: [{ module: "Leads", level: "public_read_write_delete" }],
    rules: [],
  });
}

describe("ModuleListScreen Custom View Dialog Integration", () => {
  beforeEach(() => {
    orgId = crypto.randomUUID();
    kept = {};
    resetPreferenceStoreForTests();
    localStorage.clear();
    navigation.params = new URLSearchParams();
    navigation.push.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("opens the Leads view selector without a later-module inventory", async () => {
    const user = userEvent.setup();
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("button", { name: "Custom views" }));
    expect(screen.getByRole("textbox", { name: "Search views" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Created By Me" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "All Leads" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "New Custom View" }));
    expect(await screen.findByRole("dialog", { name: "New Custom View" })).toBeTruthy();
  });

  it("names the fields to sort by and to update together in the reader's language", async () => {
    const user = userEvent.setup();
    const service = createClientRecordService(createFixtureRecordService({ ...ctx, orgId }), {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(
      <LanguageProvider language="tr">
        <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />
      </LanguageProvider>,
      { wrapper: wrapper(service) },
    );
    await user.click(await screen.findByRole("button", { name: "Sırala" }));
    await user.click(await screen.findByRole("button", { name: /Hiçbiri/ }));
    expect(await screen.findByRole("option", { name: "Şirket" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Müşteri Adayı Adı" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Company" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Şirket" }));
    await user.click(await screen.findByRole("button", { name: "İptal" }));
    const table = await screen.findByRole("table", { name: "Kayıtlar" });
    await user.click(within(table).getAllByRole("checkbox")[1] as HTMLElement);
    await user.click(await screen.findByRole("button", { name: "Toplu Güncelleştir" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Toplu Güncelleştir" }));
    await user.click(dialog.getByText("Bir alan seçin"));
    expect(await screen.findByRole("option", { name: "Şirket" })).toBeTruthy();
  });

  it("opens New Custom View dialog from ViewTabStrip custom views menu", async () => {
    const user = userEvent.setup();
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });

    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={contactsListPageConfig} />, {
      wrapper: wrapper(service),
    });

    await screen.findByRole("table", { name: "Records" });

    // Click Custom views ellipsis button
    const viewsBtn = screen.getByRole("button", { name: "Custom views" });
    await user.click(viewsBtn);

    // Click "New Custom View"
    const newViewItem = await screen.findByRole("menuitem", { name: "New Custom View" });
    await user.click(newViewItem);

    // Verify dialog opens
    const dialog = await screen.findByRole("dialog", { name: "New Custom View" });
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "New Custom View" })).toBeTruthy();
    expect(within(dialog).getByLabelText("Enter Custom View Name")).toBeTruthy();
    expect(within(dialog).getByTestId("sharing-section")).toBeTruthy(); // Admin sees sharing
    const names = within(within(dialog).getByRole("list", { name: "Available columns" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent ?? "");
    expect(names.length).toBeGreaterThan(5);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("lists the views of a group by name", async () => {
    const user = userEvent.setup();
    const service = createClientRecordService(createFixtureRecordService(ctx), {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={contactsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("button", { name: "Custom views" }));
    await screen.findByRole("menuitem", { name: "Mailing Labels" });
    const rows = screen.getAllByRole("menuitem").map((row) => row.textContent ?? "");
    const shown = rows.slice(
      rows.indexOf("Public Views") + 1,
      rows.indexOf("Unsubscribed Contacts") + 1,
    );
    expect(shown.length).toBeGreaterThan(8);
    expect(shown).toEqual([...shown].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("saves conditions on related records and shows them again", async () => {
    const user = userEvent.setup();
    const own = { ...ctx, orgId };
    const records = createFixtureRecordService(own);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const { unmount } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />,
      { wrapper: wrapper(service) },
    );
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("button", { name: "Custom views" }));
    await user.click(await screen.findByRole("menuitem", { name: "New Custom View" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New Custom View" }));
    await user.type(dialog.getByLabelText("Enter Custom View Name"), "Without notes");
    await user.click(dialog.getByRole("button", { name: "+ Add related module" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));
    // A block without a module is not finished.
    expect(dialog.getByRole("alert")).toBeTruthy();
    await user.selectOptions(dialog.getByLabelText("Related module 1"), "Notes");
    await user.selectOptions(dialog.getByLabelText("Presence 1"), "has none");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const saved = (await records.listViews("Leads")).find(({ name }) => name === "Without notes");
    expect(saved?.relatedModules).toEqual([{ module: "Notes", presence: "without", criteria: [] }]);
    unmount();
    render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId={saved?.id} />,
      { wrapper: wrapper(service) },
    );
    await screen.findByRole("table", { name: "Records" });
    await openTab(user, "Edit");
    const again = within(await screen.findByRole("dialog", { name: /Without notes/ }));
    expect((again.getByLabelText("Related module 1") as HTMLSelectElement).value).toBe("Notes");
    expect((again.getByLabelText("Presence 1") as HTMLSelectElement).value).toBe("without");
  });

  it("member can view and select shared custom views created on the server", async () => {
    const user = userEvent.setup();
    const sharedView = {
      id: "shared-1",
      name: "Shared High Value Contacts",
      systemDefined: false,
      isDefault: false,
      columns: ["Full_Name", "Email"],
      criteria: null,
      sort: null,
    };
    const records = createFixtureRecordService(ctx);
    const baseService = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const service = {
      ...baseService,
      listViewSummaries: async (m: ModuleApiName) => [
        ...(await records.listViews(m)),
        { id: sharedView.id, name: sharedView.name, systemDefined: false, isDefault: false },
      ],
      getView: async (m: ModuleApiName, id: string) =>
        id === sharedView.id ? sharedView : records.getView(m, id),
    };

    render(
      <ModuleListScreen
        orgSlug={ctx.orgSlug}
        config={contactsListPageConfig}
        currentUserId="user-member-1"
      />,
      { wrapper: wrapper(service as unknown as ReturnType<typeof createClientRecordService>) },
    );

    await screen.findByRole("table", { name: "Records" });

    // Open Custom views menu
    const viewsBtn = screen.getByRole("button", { name: "Custom views" });
    await user.click(viewsBtn);

    // Shared custom view appears in public views
    const sharedItem = await screen.findByRole("menuitem", { name: "Shared High Value Contacts" });
    expect(sharedItem).toBeTruthy();
    await user.click(sharedItem);

    // Navigates to custom view route
    expect(navigation.push).toHaveBeenCalledWith(expect.stringContaining("custom-view/shared-1"));
  });

  /** The list as one signed-in person sees it, against the real record service. */
  function screenOf(options: { hidden?: string[]; userId?: string; viewId?: string } = {}) {
    const userId = options.userId ?? ctx.userId;
    const access = accessOf(userId, options.hidden ?? []);
    const records = createFixtureRecordService(
      { ...ctx, orgId, userId },
      options.userId || options.hidden ? { access: async () => access } : {},
    );
    // Keeps the saved filters as the server does.
    let filters: SavedListFilter[] = [];
    const keep = (viewId: string, { tab, sort }: ViewUserStateChange) => {
      clock += 1000;
      kept[viewId] = {
        ...kept[viewId],
        ...(tab ? { tab, tabAt: new Date(clock).toISOString() } : {}),
        ...(sort === undefined ? {} : { userSort: sort }),
      };
    };
    const changeViewState = vi.fn(
      async (_module: string, viewId: string, change: ViewUserStateChange) => {
        const { saveFilter, deleteFilter } = change;
        keep(viewId, change);
        if (!saveFilter && !deleteFilter) return;
        const id = saveFilter?.id ?? deleteFilter;
        filters = [
          ...filters.filter((item) => item.id !== id),
          ...(saveFilter ? [saveFilter] : []),
        ];
      },
    );
    const changeModuleViews = vi.fn(async (_module: string, change: ModuleViewsChange) => {
      for (const { viewId, ...choice } of change.carried ?? []) keep(viewId, choice);
      if (change.asDropdown !== undefined) kept["*"] = { asDropdown: change.asDropdown };
    });
    const base = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "Ayşe", email: "a@example.test" }],
      changeViewState,
      changeModuleViews,
      listViewShareSubjects: async () => ({
        users: [{ id: "rep", name: "Barış" }],
        roles: [{ id: "sales", name: "Satış" }],
      }),
    });
    const service: typeof base = {
      ...base,
      listViewSummaries: async (module) =>
        (await base.listViewSummaries(module)).map((view) => ({
          ...view,
          ...kept["*"],
          ...kept[view.id],
          ...(view.id === options.viewId ? { savedFilters: filters } : {}),
        })),
    };
    const screenProps = { orgSlug: ctx.orgSlug, config: leadsListPageConfig };
    const shown = render(<ModuleListScreen {...screenProps} viewId={options.viewId} />, {
      wrapper: wrapper(service),
    });
    return { records, changeModuleViews, changeViewState, ...shown };
  }
  const openMenu = async (user: ReturnType<typeof userEvent.setup>, item: string) => {
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("button", { name: "Custom views" }));
    await user.click(await screen.findByRole("menuitem", { name: item }));
  };

  /** The arrow on the tab of the view on screen; the other tabs have one too. */
  const tabOptions = () => {
    const shown = document.querySelector("[data-view-pill]")?.textContent;
    return screen.getByRole("button", { name: `Options of ${shown}` });
  };
  const openTab = async (user: ReturnType<typeof userEvent.setup>, item: string) => {
    await screen.findByRole("table", { name: "Records" });
    await user.click(tabOptions());
    await user.click(await screen.findByRole("menuitem", { name: item }));
  };

  it("creates a view with a pattern, columns, order and sharing, then edits and deletes it", async () => {
    const user = userEvent.setup();
    const { records } = screenOf();
    await openMenu(user, "New Custom View");
    const dialog = within(await screen.findByRole("dialog", { name: "New Custom View" }));
    const save = dialog.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(dialog.getByRole("alert").textContent).toBe("Enter a custom view name.");
    await user.type(dialog.getByLabelText(/Enter Custom View Name/), "Istanbul leads");

    const add = async (number: number, field: string, value: string) => {
      await user.click(dialog.getByRole("button", { name: "+ Add condition" }));
      await user.selectOptions(dialog.getByLabelText(`Field ${number}`), field);
      if (value) await user.type(dialog.getByLabelText(`Value ${number}`), value);
    };
    await add(1, "City", "Istanbul");
    await add(2, "Company", "Istanbul");
    await add(3, "Annual_Revenue", "");
    await user.click(save);
    expect(dialog.getByRole("alert").textContent).toBe("Complete every condition, or remove it.");
    await user.type(dialog.getByLabelText("Value 3"), "1000");
    await user.tab();

    await user.click(dialog.getByRole("button", { name: "Change pattern" }));
    const pattern = dialog.getByLabelText("Criteria pattern");
    // Conditions and Save wait until the pattern is settled.
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(dialog.getByRole("button", { name: "+ Add condition" }).hasAttribute("disabled")).toBe(
      true,
    );
    await user.clear(pattern);
    await user.type(pattern, "(1 or 2) and 4");
    await user.click(dialog.getByRole("button", { name: "Apply pattern" }));
    expect(dialog.getByText(/not in the list/)).toBeTruthy();
    await user.clear(pattern);
    await user.type(pattern, "(1 or 2) and 3");
    await user.click(dialog.getByRole("button", { name: "Apply pattern" }));

    const columns = within(dialog.getByRole("list", { name: "Selected columns" }));
    await user.click(columns.getAllByRole("button", { name: /^Remove column/ })[0] as HTMLElement);
    await user.click(
      within(dialog.getByRole("list", { name: "Available columns" })).getByRole("button", {
        name: "Address - City",
      }),
    );
    await user.click(columns.getByRole("button", { name: "Move Address - City up" }));
    await user.selectOptions(dialog.getByLabelText("Sort by"), "City");
    await user.selectOptions(dialog.getByLabelText("Sort order"), "desc");
    await user.click(dialog.getByRole("radio", { name: "Selected users and roles" }));
    await user.click(save);
    expect(dialog.getByRole("alert").textContent).toBe("Choose at least one user or role.");
    await user.click(dialog.getByRole("button", { name: "Roles" }));
    await user.click(await screen.findByRole("option", { name: "Satış" }));
    await user.keyboard("{Escape}");
    await user.click(save);

    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const stored = (await records.listViews("Leads")).find((view) => view.details);
    expect(stored).toMatchObject({
      name: "Istanbul leads",
      criteria: {
        groupOperator: "and",
        group: [
          {
            groupOperator: "or",
            group: [
              { field: "City", comparator: "equal", value: "Istanbul" },
              { field: "Company", comparator: "equal", value: "Istanbul" },
            ],
          },
          { field: "Annual_Revenue", comparator: "equal", value: 1000 },
        ],
      },
      sort: { field: "City", order: "desc" },
      details: { sharing: { access: "selected", userIds: [], roleIds: ["sales"] } },
    });
    expect(stored?.columns.at(-2)).toBe("City");
    expect(navigation.push).toHaveBeenCalledWith(
      expect.stringContaining(`custom-view/${stored?.id}`),
    );
    cleanup();

    screenOf({ viewId: stored?.id });
    await screen.findAllByText("Istanbul leads");
    await openTab(user, "Edit");
    const edit = within(await screen.findByRole("dialog", { name: /^Edit Custom View/ }));
    // A renamed view keeps its conditions, whatever their nesting.
    await user.click(edit.getByRole("button", { name: "Remove condition 1" }));
    await user.clear(edit.getByLabelText(/Enter Custom View Name/));
    await user.type(edit.getByLabelText(/Enter Custom View Name/), "All leads");
    await user.click(edit.getByRole("button", { name: "Save" }));
    expect((await edit.findByRole("alert")).textContent).toBe(
      "A view with this name already exists.",
    );
    await user.type(edit.getByLabelText(/Enter Custom View Name/), " in the state");
    await user.click(edit.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await records.getView("Leads", stored?.id ?? "")).toMatchObject({
        name: "All leads in the state",
        criteria: { groupOperator: "and", group: [{ field: "Company" }, { value: 1000 }] },
      }),
    );
    navigation.push.mockClear();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openTab(user, "Delete View");
    const confirm = within(await screen.findByRole("alertdialog"));
    await user.click(confirm.getByRole("button", { name: "Delete View" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    await expect(records.getView("Leads", stored?.id ?? "")).rejects.toThrow();
  });

  it("clones a view with its conditions, and offers only the columns of a ready-made one", async () => {
    const user = userEvent.setup();
    const criteria = { field: "Company", comparator: "contains", value: "a" } as const;
    const { records } = screenOf({ viewId: "recently-created-leads" });
    await openTab(user, "Edit");
    expect(await screen.findByRole("dialog", { name: "Manage Columns Leads" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(tabOptions());
    for (const name of ["Clone", "Delete View"])
      expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBe("true");
    cleanup();
    const { id } = await records.createView("Leads", {
      name: "Rich",
      columns: ["Company"],
      criteria,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    screenOf({ viewId: id });
    await openTab(user, "Clone");
    const dialog = within(await screen.findByRole("dialog", { name: "Clone Custom View" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const copy = (await records.listViews("Leads")).find((view) => view.name === "Rich (copy)");
    expect(copy?.criteria).toEqual(criteria);
  });

  it("keeps a tab for a pinned view and closes an unpinned one", async () => {
    const user = userEvent.setup();
    screenOf({ viewId: "my-leads" });
    await openTab(user, "Pin");
    cleanup();
    screenOf();
    await user.click(await screen.findByRole("button", { name: "My Leads" }));
    expect(navigation.push).toHaveBeenLastCalledWith(expect.stringContaining("my-leads"));
    cleanup();
    screenOf({ viewId: "all-locked-leads" });
    await openTab(user, "Close View");
    expect(navigation.push).toHaveBeenLastCalledWith(expect.stringContaining("all-leads"));
  });

  it("lets the owner change a view that filters by a field they may no longer read", async () => {
    const user = userEvent.setup();
    const owner = createFixtureRecordService(
      { ...ctx, orgId, userId: "rep" },
      { access: async () => accessOf("rep", []) },
    );
    const criteria = { field: "Annual_Revenue", comparator: "greater_than", value: 10 } as const;
    const { id } = await owner.createView("Leads", {
      name: "Rich",
      columns: ["Full_Name"],
      criteria,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    screenOf({ userId: "rep", hidden: ["Annual_Revenue"], viewId: id });
    await openTab(user, "Edit");
    const dialog = within(await screen.findByRole("dialog", { name: /^Edit Custom View/ }));
    expect(dialog.getByText(/a field you are not allowed to see/)).toBeTruthy();
    expect(dialog.queryByText(/Annual Revenue/)).toBeNull();
    await user.type(dialog.getByLabelText(/Enter Custom View Name/), " ones");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect(await owner.getView("Leads", id)).toMatchObject({ name: "Rich ones", criteria }),
    );
  });

  it("remembers the view whose list opened, and a person's own default", async () => {
    const user = userEvent.setup();
    const { changeViewState, rerender } = screenOf();
    await openMenu(user, "My Leads");
    expect(navigation.push).toHaveBeenLastCalledWith(
      expect.stringContaining("custom-view/my-leads"),
    );
    // The list on screen is still All Leads; sorting it replaces the pending move.
    await user.click(screen.getByRole("button", { name: "Lead Name column options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Asc" }));
    expect(changeViewState).not.toHaveBeenCalledWith("Leads", expect.anything(), { used: true });
    rerender(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="my-leads" />,
    );
    await waitFor(() =>
      expect(changeViewState).toHaveBeenCalledWith("Leads", "my-leads", {
        used: true,
        tab: "open",
      }),
    );
    // Its tab stays when another view is on screen.
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />);
    expect(await screen.findByRole("button", { name: "Options of My Leads" })).toBeTruthy();
    await openMenu(user, "Manage Custom View");
    const dialog = within(await screen.findByRole("dialog", { name: "Manage Custom Views" }));
    expect(dialog.queryByRole("button", { name: "Edit All Leads" })).toBeNull();
    await user.click(dialog.getByRole("checkbox", { name: "Opens by default: My Leads" }));
    expect(changeViewState).toHaveBeenCalledWith("Leads", "my-leads", { isDefault: true });
    // The list being read does not change underneath.
    expect(document.querySelector("[data-view-pill]")?.textContent).toBe("All Leads");
  });

  it("keeps the order of a view until it is taken off", async () => {
    const user = userEvent.setup();
    screenOf({ viewId: "my-leads" });
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("button", { name: "Lead Name column options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Asc" }));
    cleanup();
    navigation.params = new URLSearchParams();
    screenOf({ viewId: "all-leads" });
    await screen.findByRole("table", { name: "Records" });
    expect(screen.queryByRole("button", { name: "Remove sort" })).toBeNull();
    cleanup();
    screenOf({ viewId: "my-leads" });
    await user.click(await screen.findByRole("button", { name: "Remove sort" }));
    cleanup();
    navigation.params = new URLSearchParams();
    screenOf({ viewId: "my-leads" });
    await screen.findByRole("table", { name: "Records" });
    expect(screen.queryByRole("button", { name: "Remove sort" })).toBeNull();
  });

  it("closes the tab on screen and goes to the one before it", async () => {
    const user = userEvent.setup();
    const { rerender } = screenOf({ viewId: "my-leads" });
    await openTab(user, "Close View");
    expect(navigation.push).toHaveBeenLastCalledWith(
      expect.stringContaining("custom-view/all-leads"),
    );
    await waitFor(() => expect(kept["my-leads"]?.tab).toBe("closed"));
    rerender(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="all-leads" />,
    );
    await waitFor(() =>
      expect(document.querySelector("[data-view-pill]")?.textContent).toBe("All Leads"),
    );
    // It can be found again among the closed ones, once.
    await user.click(screen.getByRole("button", { name: "Custom views" }));
    expect(screen.getAllByRole("menuitem")[0]?.textContent).toBe("Recently Closed");
  });

  it("hands the tabs and orders of an older version over to the account, once", async () => {
    const stored = {
      "list.pinned.Leads": "all-locked-leads",
      "list.open-tabs.Leads": "todays-leads,gone",
      "list.closed-tabs.Leads": "recently-created-leads",
      "list.sort.my-leads": "Company:desc",
    };
    for (const [key, value] of Object.entries(stored))
      localStorage.setItem(`crm:pref:org-1:user-1:${key}`, JSON.stringify(value));
    const { changeModuleViews, changeViewState } = screenOf({ viewId: "my-leads" });
    await screen.findByRole("table", { name: "Records" });
    await waitFor(() => expect(changeModuleViews).toHaveBeenCalledTimes(1));
    const carried = changeModuleViews.mock.calls[0]?.[1].carried ?? [];
    expect(carried.filter(({ viewId }) => viewId !== "all-leads")).toEqual([
      { viewId: "recently-created-leads", tab: "closed" },
      { viewId: "todays-leads", tab: "open" },
      { viewId: "all-locked-leads", tab: "pinned" },
      { viewId: "my-leads", tab: "open", sort: { field: "Company", order: "desc" } },
    ]);
    expect(changeViewState).toHaveBeenCalledWith("Leads", "my-leads", { used: true });
    expect(
      screen.getAllByRole("button", { name: /^Options of/ }).map((tab) => tab.ariaLabel),
    ).toEqual(["Options of All Locked Leads", "Options of Today's Leads", "Options of My Leads"]);
    expect(await screen.findByRole("button", { name: "Remove sort" })).toBeTruthy();
    await waitFor(() =>
      expect(
        Object.keys(stored).map((key) => localStorage.getItem(`crm:pref:org-1:user-1:${key}`)),
      ).toEqual([null, null, null, null]),
    );
    cleanup();
    const again = screenOf({ viewId: "my-leads" });
    await screen.findByRole("button", { name: "Options of Today's Leads" });
    expect(again.changeModuleViews).not.toHaveBeenCalled();
  });

  it("saves the applied filter under a name, opens, changes, renames and deletes it", async () => {
    const user = userEvent.setup();
    const { records, changeViewState, rerender } = screenOf({ viewId: "my-leads" });
    const config = {
      ...leadsListPageConfig,
      filterGroups: buildLeadsFilterGroups({
        fields: (await records.getModule("Leads")).fields,
        users: [],
        linkField: leadsListPageConfig.linkField,
        currencyCode: "TRY",
      }),
    };
    const refresh = () =>
      rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="my-leads" />);
    refresh();
    const lastSaved = () =>
      changeViewState.mock.calls
        .map(([, , change]) => change)
        .filter((change) => change.saveFilter || change.deleteFilter)
        .at(-1);
    await user.click(await screen.findByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    expect(screen.queryByRole("button", { name: "Save Filter" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    refresh();
    await user.click(await screen.findByRole("button", { name: "Save Filter" }));
    const naming = within(await screen.findByRole("dialog", { name: "Save Filter" }));
    expect(naming.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.type(naming.getByLabelText("Filter Name"), "Examples");
    await user.click(naming.getByRole("button", { name: "Save" }));
    refresh();
    expect(lastSaved()?.saveFilter).toMatchObject({
      name: "Examples",
      value: { filters: [{ itemId: "Company", value: "Example" }] },
    });
    const id = lastSaved()?.saveFilter?.id;
    const list = await screen.findByRole("list", { name: "Saved Filters" });
    const row = () => within(list).getByRole("button", { name: /^Examples/, pressed: true });
    expect(row()).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save Filter" })).toBeNull();

    // A change can go into the same filter.
    await user.type(screen.getByRole("textbox", { name: "Company value" }), " Ltd");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    refresh();
    await user.click(await screen.findByRole("button", { name: "Save Filter" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Save",
      "Save as New",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Save" }));
    expect(lastSaved()?.saveFilter).toMatchObject({
      id,
      value: { filters: [{ value: "Example Ltd" }] },
    });

    // Taken off, it can be opened again.
    await user.click(screen.getByRole("button", { name: "Remove filter" }));
    refresh();
    await user.click(
      await within(list).findByRole("button", { name: /^Examples/, pressed: false }),
    );
    refresh();
    expect(await screen.findByRole("textbox", { name: "Company value" })).toHaveProperty(
      "value",
      "Example Ltd",
    );

    const command = async (name: string) => {
      await user.click(screen.getByRole("button", { name: "Examples options" }));
      await user.click(await screen.findByRole("menuitem", { name }));
    };
    await command("Rename");
    const renaming = within(await screen.findByRole("dialog", { name: "Rename Filter" }));
    await user.type(renaming.getByLabelText("Filter Name"), " 2");
    await user.click(renaming.getByRole("button", { name: "Cancel" }));
    expect(lastSaved()?.saveFilter).toMatchObject({ name: "Examples" });
    await command("Delete");
    await user.click(await screen.findByRole("button", { name: "Yes, Delete it" }));
    expect(lastSaved()).toEqual({ deleteFilter: id });
    refresh();
    await waitFor(() => expect(screen.queryByRole("list", { name: "Saved Filters" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Remove filter" })).toBeNull();
  });

  it("does not open a saved filter on a field that is gone from the panel", async () => {
    const user = userEvent.setup();
    const { records } = screenOf();
    cleanup();
    navigation.push.mockClear();
    const views = await records.listViews("Leads");
    const service = {
      ...createClientRecordService(records, { listUsers: async () => [] }),
      listViewSummaries: async () =>
        views.map((view) => ({
          ...view,
          savedFilters: [
            {
              id: "f1",
              name: "Old field",
              value: { filters: [{ itemId: "Gone__c", operatorId: "is", value: "x" }] },
            },
          ],
        })),
    };
    render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="my-leads" />,
      { wrapper: wrapper(service) },
    );
    await screen.findByRole("table", { name: "Records" });
    await user.click(await screen.findByRole("button", { name: /^Old field/, pressed: false }));
    expect(await screen.findByText(/^This filter cannot be used any more/)).toBeTruthy();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Remove filter" })).toBeNull();
  });
});
