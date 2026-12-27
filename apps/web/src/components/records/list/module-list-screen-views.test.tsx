import { buildAccessSnapshot, standardPermissions, toClientPermissions } from "@crm/core/access";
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
import { PermissionsProvider } from "@/lib/access";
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
    expect(navigation.push).toHaveBeenLastCalledWith("/crm/org-1/tab/Leads/custom-views/create");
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
    await user.click(await screen.findByRole("button", { name: "Sıralama Ölçütü Bulunamadı" }));
    expect(await screen.findByRole("option", { name: "Şirket" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Müşteri Adayı Adı" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Company" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Şirket" }));
    await user.click(await screen.findByRole("button", { name: "İptal" }));
    const table = await screen.findByRole("table", { name: "Kayıtlar" });
    await user.click(within(table).getAllByRole("checkbox")[1] as HTMLElement);
    await user.click(await screen.findByRole("button", { name: "Toplu Güncelleştir" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Toplu Güncelleştir" }));
    await user.click(dialog.getByText("Bir alan seç"));
    expect(await screen.findByRole("option", { name: "Şirket" })).toBeTruthy();
  });

  it("offers campaigns only to those who may add members to one", async () => {
    const user = userEvent.setup();
    const service = createClientRecordService(createFixtureRecordService({ ...ctx, orgId }), {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    for (const may of [true, false]) {
      const permissions = structuredClone(standardPermissions());
      const { Campaigns } = permissions.modules;
      if (Campaigns) permissions.modules.Campaigns = { ...Campaigns, create: may };
      const snapshot = buildAccessSnapshot({
        orgId,
        userId: ctx.userId,
        version: 1,
        profile: { id: "p", name: "P", kind: "standard", permissions },
        fieldRows: [],
        roles: [{ id: "sales", name: "Satış", parentRoleId: null, shareWithPeers: false }],
        members: [{ userId: ctx.userId, roleId: "sales", profileId: "p" }],
        groupMembers: [],
        defaults: [],
        rules: [],
      });
      render(
        <PermissionsProvider permissions={toClientPermissions(snapshot, ["Leads", "Campaigns"])}>
          <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />
        </PermissionsProvider>,
        { wrapper: wrapper(service) },
      );
      const table = await screen.findByRole("table", { name: "Records" });
      await user.click(within(table).getAllByRole("checkbox")[1] as HTMLElement);
      await user.click(await screen.findByRole("button", { name: "Actions" }));
      expect(await screen.findByRole("menuitem", { name: "Create Task" })).toBeTruthy();
      expect(screen.queryAllByRole("menuitem", { name: "Add to Campaigns" })).toHaveLength(
        may ? 1 : 0,
      );
      cleanup();
    }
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
    const keep = (viewId: string, { tab, sort, settings }: ViewUserStateChange) => {
      clock += 1000;
      kept[viewId] = {
        ...kept[viewId],
        ...(tab ? { tab, tabAt: new Date(clock).toISOString() } : {}),
        ...(sort === undefined ? {} : { userSort: sort }),
        ...(settings ? { settings: { ...kept[viewId]?.settings, ...settings } as object } : {}),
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
      const settings = { ...change.carriedSettings, ...change.settings } as object;
      kept["*"] = { ...kept["*"], settings: { ...kept["*"]?.settings, ...settings } };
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
          settings: { ...kept["*"]?.settings, ...kept[view.id]?.settings },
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

  it("opens the pages that change and copy a view, and deletes one", async () => {
    const user = userEvent.setup();
    const { records } = screenOf({ viewId: "recently-created-leads" });
    await openTab(user, "Edit");
    expect(navigation.push).toHaveBeenLastCalledWith(
      "/crm/org-1/tab/Leads/custom-views/recently-created-leads/edit",
    );
    await user.click(tabOptions());
    for (const name of ["Clone", "Delete View"])
      expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBe("true");
    cleanup();
    const { id } = await records.createView("Leads", {
      name: "Rich",
      columns: ["Company"],
      criteria: null,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    screenOf({ viewId: id });
    await openTab(user, "Clone");
    expect(navigation.push).toHaveBeenLastCalledWith(
      `/crm/org-1/tab/Leads/custom-views/${id}/clone`,
    );
    await openTab(user, "Delete View");
    const confirm = within(await screen.findByRole("alertdialog"));
    await user.click(confirm.getByRole("button", { name: "Delete View" }));
    await waitFor(() =>
      expect(navigation.push).toHaveBeenLastCalledWith("/crm/org-1/tab/Leads/list"),
    );
    await expect(records.getView("Leads", id)).rejects.toThrow();
  });

  it("shows a locked view of somebody else as its owner made it", async () => {
    const owner = createFixtureRecordService(
      { ...ctx, orgId, userId: "rep" },
      { access: async () => accessOf("rep", []) },
    );
    const input = {
      name: "Fixed",
      columns: ["Full_Name", "Email"],
      criteria: null,
      sort: null,
      sharing: { access: "everyone", userIds: [], roleIds: [] },
    } as const;
    const { id } = await owner.createView("Leads", { ...input, locked: true });
    kept[id] = {
      userSort: { field: "Company", order: "asc" },
      settings: { columns: ["Company"] },
    };
    const user = userEvent.setup();
    screenOf({ userId: "other", viewId: id });
    const table = await screen.findByRole("table", { name: "Records" });
    expect(within(table).getByRole("columnheader", { name: /Email/ })).toBeTruthy();
    expect(within(table).queryByRole("columnheader", { name: /Company/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove sort" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Email column options/ }));
    await screen.findByRole("menuitem", { name: "Asc" });
    expect(screen.queryByRole("menuitem", { name: "Hide Column" })).toBeNull();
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

  it("remembers the view whose list opened", async () => {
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
    expect(navigation.push).toHaveBeenLastCalledWith("/crm/org-1/tab/Leads/custom-views/manage");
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
      // No field name; the account would refuse everything for it.
      "list.sort.todays-leads": "Last, first:asc",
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
      ).toEqual([null, null, null, null, null]),
    );
    cleanup();
    const again = screenOf({ viewId: "my-leads" });
    await screen.findByRole("button", { name: "Options of Today's Leads" });
    expect(again.changeModuleViews).not.toHaveBeenCalled();
  });

  it("takes over what the browser held of the list settings and keeps new ones", async () => {
    const stored = {
      "list.columns.my-leads": "Full_Name,Company",
      "list.fixed.my-leads": "Company",
      "list-column-widths:Leads:my-leads": '{"Company":300}',
      "list.wrap-text.my-leads": false,
      "list.per-page": 10,
      "list.presentation.Leads": "table",
    };
    for (const [key, value] of Object.entries(stored))
      localStorage.setItem(`crm:pref:org-1:user-1:${key}`, JSON.stringify(value));
    const { changeModuleViews, changeViewState } = screenOf({ viewId: "my-leads" });
    const table = await screen.findByRole("table", { name: "Records" });
    await waitFor(() => expect(changeModuleViews).toHaveBeenCalledTimes(1));
    expect(changeModuleViews.mock.calls[0]?.[1]).toMatchObject({
      carriedSettings: { presentation: "table", perPage: 10 },
      carried: [
        {
          viewId: "my-leads",
          settings: {
            columns: ["Full_Name", "Company"],
            fixed: ["Company"],
            widths: { Company: 300 },
            wrapText: false,
          },
        },
      ],
    });
    await waitFor(() =>
      expect(within(table).queryByRole("columnheader", { name: /Email/ })).toBeNull(),
    );
    await waitFor(() =>
      expect(localStorage.getItem("crm:pref:org-1:user-1:list.per-page")).toBeNull(),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Company column options/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Hide Column" }));
    await waitFor(() =>
      expect(changeViewState).toHaveBeenLastCalledWith("Leads", "my-leads", {
        settings: { columns: ["Full_Name"] },
      }),
    );
    cleanup();
    screenOf({ viewId: "my-leads" });
    const again = await screen.findByRole("table", { name: "Records" });
    expect(within(again).queryByRole("columnheader", { name: /Company/ })).toBeNull();
  });

  it("leaves out a chosen column that is gone, and shows the view's own when none is left", async () => {
    kept["my-leads"] = { settings: { columns: ["Gone_Field", "Company"] } };
    screenOf({ viewId: "my-leads" });
    let table = await screen.findByRole("table", { name: "Records" });
    expect(within(table).getByRole("columnheader", { name: /Company/ })).toBeTruthy();
    expect(within(table).queryByRole("columnheader", { name: /Email/ })).toBeNull();
    cleanup();
    kept["my-leads"] = { settings: { columns: ["Gone_Field"] } };
    screenOf({ viewId: "my-leads" });
    table = await screen.findByRole("table", { name: "Records" });
    expect(within(table).getByRole("columnheader", { name: /Email/ })).toBeTruthy();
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
