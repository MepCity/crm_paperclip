import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { ListSettings } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { Profiler, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { resetPreferenceStoreForTests } from "@/lib/preferences";
import { NO_LIST_FILTER, readListFilter, writeListFilter } from "@/lib/records/list-filter-state";
import { readRecordListContext, recordListContextKey } from "@/lib/records/record-list-context";
import { accountsListPageConfig } from "@/modules/accounts/list-config";
import { contactsListPageConfig } from "@/modules/contacts/list-config";
import { dealsListPageConfig } from "@/modules/deals/list-config";
import { LEADS_LIST_CURRENCY_CODE, leadsListPageConfig } from "@/modules/leads/list-config";
import { buildLeadsFilterGroups } from "@/modules/leads/list-filters";
import { meetingsListPageConfig } from "@/modules/meetings/list-config";
import { tasksListPageConfig } from "@/modules/tasks/list-config";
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
  usePathname: () => null,
  useRouter: () => navigation,
  useSearchParams: () => navigation.params,
}));

function wrapper(service: ReturnType<typeof createClientRecordService>) {
  return function Provider({ children }: { children: ReactNode }) {
    return (
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        {children}
      </ApiProvider>
    );
  };
}

let keptSettings: { views: Record<string, ListSettings>; module: ListSettings };

/** The service with an account behind it that remembers list settings across the screens of a test. */
function keepingSettings(service: ReturnType<typeof createClientRecordService>): typeof service {
  return {
    ...service,
    listViewSummaries: async (module) =>
      (await service.listViewSummaries(module)).map((view) => ({
        ...view,
        settings: { ...keptSettings.module, ...keptSettings.views[view.id] },
      })),
    changeViewState: async (_module, viewId, { settings }) => {
      keptSettings.views[viewId] = { ...keptSettings.views[viewId], ...settings } as ListSettings;
    },
    changeModuleViews: async (_module, { settings }) => {
      keptSettings.module = { ...keptSettings.module, ...settings } as ListSettings;
    },
  };
}

function recordIdsInDomTable(): string[] {
  const table = screen.getByRole("table", { name: "Records" });
  const links = within(table).getAllByRole("link");
  const ids: string[] = [];
  for (const link of links) {
    const href = link.getAttribute("href") ?? "";
    const match = href.match(/\/Leads\/([^/?#]+)/);
    if (match?.[1]) ids.push(match[1]);
  }
  return ids;
}

async function fixturePageRecordIds(
  records: ReturnType<typeof createFixtureRecordService>,
  listSpy: ReturnType<typeof vi.spyOn>,
): Promise<string[]> {
  const query = listSpy.mock.calls.at(-1)?.[1];
  if (!query) throw new Error("Expected list query.");
  const page = await records.list("Leads", query);
  return page.records.map((record) => record.id);
}

function rowSelectCheckboxForRecordName(name: string) {
  const row = screen.getByRole("row", { name: new RegExp(name) });
  return within(row).getByRole("checkbox", { name: /Select / });
}

async function firstFixtureRecordOnCurrentListPage(
  records: ReturnType<typeof createFixtureRecordService>,
  listSpy: ReturnType<typeof vi.spyOn>,
) {
  const listQuery = listSpy.mock.calls.at(-1)?.[1];
  if (!listQuery) throw new Error("Expected list query.");
  const fixturePage = await records.list("Leads", listQuery);
  const selectedRecord = fixturePage.records[0];
  if (!selectedRecord) throw new Error("Expected a fixture record.");
  const selectedName = String(selectedRecord.fields.Full_Name ?? "");
  return { selectedRecord, selectedName };
}

function tableRowSelectCheckboxes(): HTMLInputElement[] {
  const table = screen.getByRole("table", { name: "Records" });
  return within(table).getAllByRole("checkbox", { name: /Select / }) as HTMLInputElement[];
}

async function expectAllTableRowSelectsUnchecked() {
  await waitFor(() => {
    for (const checkbox of tableRowSelectCheckboxes()) {
      expect(checkbox.checked).toBe(false);
    }
  });
}

function expectRowAbsentFromTable(recordName: string) {
  expect(screen.queryByRole("row", { name: new RegExp(recordName) })).toBeNull();
}

function expectRowSelectUnchecked(recordName: string) {
  const row = screen.getByRole("row", { name: new RegExp(recordName) });
  const checkbox = within(row).getByRole("checkbox", { name: /Select / }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
}

async function selectFirstFixtureRecordOnCurrentListPage(
  records: ReturnType<typeof createFixtureRecordService>,
  listSpy: ReturnType<typeof vi.spyOn>,
  user: ReturnType<typeof userEvent.setup>,
) {
  const { selectedName } = await firstFixtureRecordOnCurrentListPage(records, listSpy);
  await user.click(rowSelectCheckboxForRecordName(selectedName));
  await waitFor(() => {
    expect((rowSelectCheckboxForRecordName(selectedName) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("1 Record Selected.")).toBeTruthy();
  });
  return { selectedName };
}

async function expectNoTableRowSelection() {
  await waitFor(() => {
    expect(screen.queryByText("1 Record Selected.")).toBeNull();
  });
  await expectAllTableRowSelectsUnchecked();
}

async function leadsConfigWithFilters(service: ReturnType<typeof createFixtureRecordService>) {
  const module = await service.getModule("Leads");
  return {
    ...leadsListPageConfig,
    filterGroups: buildLeadsFilterGroups({
      fields: module.fields,
      users: [{ userId: ctx.userId, name: "User" }],
      linkField: leadsListPageConfig.linkField,
      currencyCode: LEADS_LIST_CURRENCY_CODE,
    }),
  };
}

let fixtureOrgSequence = 0;

beforeEach(() => {
  keptSettings = { views: {}, module: {} };
  // Mutating scenarios must not shift the seeded rows seen by later tests.
  ctx.orgId = `list-screen-${++fixtureOrgSequence}`;
});

afterEach(() => {
  cleanup();
  navigation.params = new URLSearchParams();
  resetPreferenceStoreForTests();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

it("keeps the phone filter local and saves a phone page-size choice", async () => {
  keptSettings.module = { filterOpen: false };
  const service = keepingSettings(
    createClientRecordService(createFixtureRecordService(ctx), { listUsers: async () => [] }),
  );
  const save = vi.spyOn(service, "changeModuleViews");
  const { container } = render(
    <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />,
    { wrapper: wrapper(service) },
  );
  await screen.findByRole("table", { name: "Records" });
  const body = container.querySelector(".module-list-body");
  const phoneToggle = container.querySelector('[data-filter-toggle="phone"]');
  if (!body || !phoneToggle) throw new Error("Missing phone filter controls");

  expect(body.getAttribute("data-phone-filter-open")).toBe("false");
  expect(screen.queryByRole("region", { name: "Filter Leads by" })).toBeNull();
  fireEvent.click(phoneToggle);
  expect(phoneToggle.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("region", { name: "Filter Leads by" })).toBeTruthy();
  fireEvent.click(phoneToggle);
  expect(phoneToggle.getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("region", { name: "Filter Leads by" })).toBeNull();
  expect(body.getAttribute("data-filter-open")).toBe("false");
  expect(save).not.toHaveBeenCalled();

  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(width < 48rem)" }));
  try {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "View Settings" }));
    await user.click(await screen.findByRole("menuitem", { name: "Records Per Page 30" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "20" }));
    await waitFor(() => expect(keptSettings.module).toEqual({ filterOpen: false, perPage: 20 }));
  } finally {
    vi.unstubAllGlobals();
  }
});

function letterControl() {
  return screen.getByRole("button", { name: "Filter by first letter" });
}

async function pickLetter(user: ReturnType<typeof userEvent.setup>, letter: string) {
  await user.click(letterControl());
  const list = await screen.findByRole("listbox", { name: "Filter by first letter choices" });
  await user.click(within(list).getByRole("option", { name: letter }));
  await waitFor(() => {
    expect(screen.queryByRole("listbox")).toBeNull();
  });
}

function screenWithFixture() {
  const records = createFixtureRecordService(ctx);
  const listSpy = vi.spyOn(records, "list");
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
  });
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(keepingSettings(service)),
  });
  return {
    listSpy,
    /** The query the screen last used for the default view, whatever id the fixture gives it. */
    perPageSizesRequested: () => listSpy.mock.calls.map(([, query]) => query?.perPage),
  };
}

/** Opens View Settings and one of its submenus from the keyboard. `rowName` is the parent
 * row's label plus the value in effect, which is also the submenu's accessible name. */
async function openViewSubmenu(user: UserEvent, rowName: string) {
  const trigger = screen.getByRole("button", { name: "View Settings" });
  trigger.focus();
  await user.keyboard("{Enter}");
  const item = screen.getByRole("menuitem", { name: rowName });
  item.focus();
  await user.keyboard("{ArrowRight}");
  await waitFor(() => expect(screen.getByRole("menu", { name: rowName })).toBeTruthy());
}

describe("ModuleListScreen", () => {
  it("shows empty state and zero total for an empty view", async () => {
    const records = createFixtureRecordService(ctx);
    vi.spyOn(records, "list").mockResolvedValue({
      records: [],
      page: 1,
      perPage: 30,
      moreRecords: false,
      sort: { field: "id", order: "desc" },
    });
    vi.spyOn(records, "count").mockResolvedValue(0);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(
      <ModuleListScreen
        orgSlug={ctx.orgSlug}
        config={leadsListPageConfig}
        viewId="converted-leads"
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByText(/No Leads found\./)).toBeTruthy();
    });
    expect(screen.getByText("Total Records")).toBeTruthy();
    expect(document.querySelector("[data-part=total-value]")?.textContent).toBe("0");
  });

  it("refresh re-fetches list and count without reloading module metadata", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const getModuleSpy = vi.spyOn(service, "getModule");
    const listSpy = vi.spyOn(service, "list");
    const countSpy = vi.spyOn(service, "count");
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
      expect(getModuleSpy.mock.calls.length).toBeGreaterThan(0);
    });
    // Refresh icon starts hidden until the reader uses the toolbar or data ages.
    expect(screen.queryByRole("button", { name: "Refresh Custom View" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sort" }));
    await user.keyboard("{Escape}");
    const refreshButton = screen.getByRole("button", { name: "Refresh Custom View" });
    const listCallsBefore = listSpy.mock.calls.length;
    const countCallsBefore = countSpy.mock.calls.length;
    const moduleCallsBefore = getModuleSpy.mock.calls.length;
    await user.click(refreshButton);
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBe(listCallsBefore + 1);
      expect(countSpy.mock.calls.length).toBe(countCallsBefore + 1);
    });
    expect(getModuleSpy.mock.calls.length).toBe(moduleCallsBefore);
    const lastListQuery = listSpy.mock.calls.at(-1)?.[1];
    const priorListQuery = listSpy.mock.calls.at(-2)?.[1];
    expect(lastListQuery).toEqual(priorListQuery);
  });

  it("shows not found for an unknown view id", async () => {
    const records = createFixtureRecordService(ctx);
    const broken = {
      ...records,
      getView: async () => {
        throw new NotFoundError();
      },
    };
    const service = createClientRecordService(broken, {
      listUsers: async () => [],
    });
    render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="missing-view" />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByText(/could not be found/i)).toBeTruthy();
    });
  });

  it("opens Leads with 30 records per page, like every other module", async () => {
    navigation.params = new URLSearchParams();
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, { listUsers: async () => [] });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => expect(listSpy.mock.calls.at(-1)?.[1]?.perPage).toBe(30));
  });

  it("applies a filter to list and count and resets to page 1", async () => {
    navigation.params = new URLSearchParams("page=2");
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const { selectedName } = await firstFixtureRecordOnCurrentListPage(records, listSpy);
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.click(screen.getByRole("textbox", { name: "Company value" }));
    await user.paste("Example");
    await user.click(rowSelectCheckboxForRecordName(selectedName));
    await waitFor(() => {
      expect((rowSelectCheckboxForRecordName(selectedName) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    });
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      const listQuery = listSpy.mock.calls.at(-1)?.[1];
      const countQuery = countSpy.mock.calls.at(-1)?.[1];
      expect(listQuery?.filters).toEqual({
        field: "Company",
        comparator: "contains",
        value: "Example",
      });
      expect(countQuery?.filters).toEqual(listQuery?.filters);
      expect(listQuery?.page).toBe(1);
    });
    await waitFor(() => {
      expect(screen.queryByText("1 Record Selected.")).toBeNull();
    });
    expectRowAbsentFromTable(selectedName);
    await expectAllTableRowSelectsUnchecked();
    expect(navigation.push).toHaveBeenCalled();
  });

  it.each([false, true])(
    "restores the applied operator and value after reopening (discard draft: %s)",
    async (changeDraft) => {
      const records = createFixtureRecordService(ctx);
      const config = await leadsConfigWithFilters(records);
      const listSpy = vi.spyOn(records, "list");
      const service = createClientRecordService(records, {
        listUsers: async () => [],
      });
      const user = userEvent.setup();
      render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
        wrapper: wrapper(service),
      });
      await screen.findByRole("table", { name: "Records" });
      await user.click(screen.getByRole("checkbox", { name: "Company" }));
      await user.click(screen.getByRole("button", { name: /Company operator$/ }));
      await user.click(screen.getByRole("option", { name: "is" }));
      await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
      await user.click(screen.getByRole("button", { name: "Apply Filter" }));
      await waitFor(() => {
        expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
          field: "Company",
          comparator: "equal",
          value: "Example",
        });
      });
      if (changeDraft) {
        await user.clear(screen.getByRole("textbox", { name: "Company value" }));
        await user.type(screen.getByRole("textbox", { name: "Company value" }), "Draft");
        await user.click(screen.getByRole("button", { name: /Company operator$/ }));
        await user.click(screen.getByRole("option", { name: "contains" }));
        await user.click(screen.getByRole("checkbox", { name: "Email" }));
      }
      await user.click(screen.getByRole("button", { name: "Filter" }));
      expect(screen.queryByRole("region", { name: "Filter Leads by" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Filter" }));
      expect((screen.getByRole("checkbox", { name: "Company" }) as HTMLInputElement).checked).toBe(
        true,
      );
      expect((screen.getByRole("checkbox", { name: "Email" }) as HTMLInputElement).checked).toBe(
        false,
      );
      expect(
        (screen.getByRole("textbox", { name: "Company value" }) as HTMLInputElement).value,
      ).toBe("Example");
      expect(screen.getByRole("button", { name: /Company operator$/ }).textContent).toBe("is");
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
        field: "Company",
        comparator: "equal",
        value: "Example",
      });
    },
  );

  it("discards an unapplied field selection when the filter panel closes", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const service = createClientRecordService(records, {
      listUsers: async () => [],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect((screen.getByRole("checkbox", { name: "Company" }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.queryByRole("textbox", { name: "Company value" })).toBeNull();
  });

  it("clears applied filters from list and count queries", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const baselineIds = await fixturePageRecordIds(records, listSpy);
    const { selectedName } = await firstFixtureRecordOnCurrentListPage(records, listSpy);
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.click(screen.getByRole("textbox", { name: "Company value" }));
    await user.paste("Example");
    await user.click(rowSelectCheckboxForRecordName(selectedName));
    await waitFor(() => {
      expect((rowSelectCheckboxForRecordName(selectedName) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    });
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
    });
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(screen.queryByText("1 Record Selected.")).toBeNull();
      expect(recordIdsInDomTable()).toEqual(baselineIds);
    });
    expectRowSelectUnchecked(selectedName);
  });

  it("clears applied filter from list and count queries when the last checkbox is unchecked", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const baselineIds = await fixturePageRecordIds(records, listSpy);
    const { selectedName } = await firstFixtureRecordOnCurrentListPage(records, listSpy);
    const companyCheckbox = screen.getByRole("checkbox", { name: "Company" });
    await user.click(companyCheckbox);
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
        field: "Company",
        comparator: "contains",
        value: "Example",
      });
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(
        listSpy.mock.calls.at(-1)?.[1]?.filters,
      );
    });
    await user.click(rowSelectCheckboxForRecordName(selectedName));
    await waitFor(() => {
      expect((rowSelectCheckboxForRecordName(selectedName) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    });
    await user.click(companyCheckbox);
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(screen.queryByText("1 Record Selected.")).toBeNull();
      expect(recordIdsInDomTable()).toEqual(baselineIds);
    });
    expectRowSelectUnchecked(selectedName);
  });

  it("resets to page 1 when the last checkbox is unchecked with an applied filter while on page 2", async () => {
    navigation.params = new URLSearchParams();
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const companyCheckbox = screen.getByRole("checkbox", { name: "Company" });
    await user.click(companyCheckbox);
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    // Simulate navigating to page 2 while the filter is applied (its key stays in the address)
    navigation.params = new URLSearchParams(navigation.params);
    navigation.params.set("page", "2");
    navigation.push.mockClear();
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />);
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
    });
    // Uncheck the last checkbox
    await user.click(companyCheckbox);
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    expect(navigation.push).toHaveBeenCalledTimes(1);
  });

  it("resets to page 1 and clears filters with exactly one push when Clear is pressed with an applied filter on page 2", async () => {
    navigation.params = new URLSearchParams();
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const companyCheckbox = screen.getByRole("checkbox", { name: "Company" });
    await user.click(companyCheckbox);
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    // Simulate navigating to page 2 while the filter is applied (its key stays in the address)
    navigation.params = new URLSearchParams(navigation.params);
    navigation.params.set("page", "2");
    navigation.push.mockClear();
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />);
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
    });
    // Click Clear
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    expect(navigation.push).toHaveBeenCalledTimes(1);
  });

  it("changes the address at once when the list stays on its own page", async () => {
    navigation.params = new URLSearchParams();
    navigation.push.mockClear();
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const user = userEvent.setup();
    const listPath = config.paths.defaultList(ctx.orgSlug, config.module);
    window.history.replaceState(null, "", listPath);
    try {
      render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
        wrapper: wrapper(createClientRecordService(records, { listUsers: async () => [] })),
      });
      await user.click(await screen.findByRole("checkbox", { name: "Company" }));
      await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
      await user.click(screen.getByRole("button", { name: "Apply Filter" }));
      await waitFor(() => expect(window.location.search).toContain("filter="));
      expect(navigation.push).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("builds a filter on the address, not on a render that still shows the removed letter", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const user = userEvent.setup();
    const listPath = config.paths.customList(ctx.orgSlug, config.module, "all-leads");
    const letter = writeListFilter(ctx.orgSlug, config.module, "all-leads", {
      ...NO_LIST_FILTER,
      letter: "A",
    });
    navigation.params = new URLSearchParams({ filter: letter ?? "" });
    // The letter was removed and the list sorted a moment ago; the screen has not caught up.
    window.history.replaceState(null, "", `${listPath}?sort_by=Company&sort_order=asc`);
    try {
      render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />, {
        wrapper: wrapper(createClientRecordService(records, { listUsers: async () => [] })),
      });
      await user.click(await screen.findByRole("checkbox", { name: "Company" }));
      await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
      await user.click(screen.getByRole("button", { name: "Apply Filter" }));
      await waitFor(() => expect(window.location.search).toContain("filter="));
      const address = new URLSearchParams(window.location.search);
      const applied = readListFilter(
        ctx.orgSlug,
        config.module,
        "all-leads",
        address.get("filter"),
      );
      expect(applied.filters).toHaveLength(1);
      expect(applied.letter).toBeNull();
      expect(address.get("sort_by")).toBe("Company");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("never loads the open page in a newly chosen size", async () => {
    navigation.params = new URLSearchParams("page=2");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const user = userEvent.setup();
    const listPath = leadsListPageConfig.paths.customList(ctx.orgSlug, "Leads", "all-leads");
    window.history.replaceState(null, "", `${listPath}?page=2`);
    try {
      const screenOf = () => (
        <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="all-leads" />
      );
      const { rerender } = render(screenOf(), {
        wrapper: wrapper(createClientRecordService(records, { listUsers: async () => [] })),
      });
      await user.click(await screen.findByRole("button", { name: "View Settings" }));
      await user.click(await screen.findByRole("menuitem", { name: /Records Per Page/ }));
      await user.click(await screen.findByRole("menuitemradio", { name: "20" }));
      await waitFor(() => expect(window.location.search).toContain("per_page=20"));
      const sizes = () => listSpy.mock.calls.map(([, query]) => `${query?.page}/${query?.perPage}`);
      expect(sizes()).not.toContain("2/20");
      // The address reaches the screen: page 1 loads and the size is kept for later visits.
      navigation.params = new URLSearchParams(window.location.search);
      rerender(screenOf());
      await waitFor(() => expect(sizes()).toContain("1/20"));
      navigation.params = new URLSearchParams("page=3");
      rerender(screenOf());
      await waitFor(() => expect(sizes()).toContain("3/20"));
      expect(sizes()).not.toContain("2/20");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("sorts by a column on the address, not on a render that still shows the removed letter", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const user = userEvent.setup();
    const listPath = config.paths.customList(ctx.orgSlug, config.module, "all-leads");
    const letter = writeListFilter(ctx.orgSlug, config.module, "all-leads", {
      ...NO_LIST_FILTER,
      letter: "A",
    });
    navigation.params = new URLSearchParams({ filter: letter ?? "", page: "2" });
    // The letter was removed a moment ago; the screen still shows it and page 2.
    window.history.replaceState(null, "", `${listPath}?page=2`);
    try {
      render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />, {
        wrapper: wrapper(createClientRecordService(records, { listUsers: async () => [] })),
      });
      await screen.findByRole("table", { name: "Records" });
      await user.click(screen.getByRole("button", { name: "Company column options" }));
      await user.click(await screen.findByRole("menuitem", { name: "Desc" }));
      await waitFor(() => expect(window.location.search).toContain("sort_by=Company"));
      const address = new URLSearchParams(window.location.search);
      expect(address.get("filter")).toBeNull();
      expect(address.get("sort_order")).toBe("desc");
      expect(address.get("page")).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("restores the applied filter and its panel row from the address after a reload", async () => {
    navigation.params = new URLSearchParams("sort_by=Company&sort_order=asc");
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const options = {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    };
    const user = userEvent.setup();
    const screenElement = () => (
      <ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />
    );
    const first = render(screenElement(), {
      wrapper: wrapper(createClientRecordService(records, options)),
    });
    await user.click(await screen.findByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy());
    const filters = listSpy.mock.calls.at(-1)?.[1]?.filters;
    const address = navigation.params.toString();
    expect(address).toContain("filter=");
    expect(address).toContain("sort_by=Company");
    expect(address).not.toContain("Example");

    // A reload: everything but the address and the session storage is gone.
    first.unmount();
    listSpy.mockClear();
    const second = render(screenElement(), {
      wrapper: wrapper(createClientRecordService(records, options)),
    });
    await screen.findByRole("table", { name: "Records" });
    expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(filters);
    expect((screen.getByRole("textbox", { name: "Company value" }) as HTMLInputElement).value).toBe(
      "Example",
    );

    // The back button: the previous address had no filter.
    navigation.params = new URLSearchParams("sort_by=Company&sort_order=asc");
    second.rerender(screenElement());
    await waitFor(() => expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined());
    expect(screen.queryByRole("textbox", { name: "Company value" })).toBeNull();
    // And forward again.
    navigation.params = new URLSearchParams(address);
    second.rerender(screenElement());
    await waitFor(() => expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(filters));
    expect((screen.getByRole("textbox", { name: "Company value" }) as HTMLInputElement).value).toBe(
      "Example",
    );
  });

  it("keeps applied criteria when one of multiple selected checkboxes is unchecked", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const companyCheckbox = screen.getByRole("checkbox", { name: "Company" });
    const emailCheckbox = screen.getByRole("checkbox", { name: "Email" });
    await user.click(companyCheckbox);
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(emailCheckbox);
    await user.type(screen.getByRole("textbox", { name: "Email value" }), "test@example.com");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
    });
    const appliedBefore = listSpy.mock.calls.at(-1)?.[1]?.filters;
    // Uncheck only Email; Company remains checked
    await user.click(emailCheckbox);
    // Applied criteria must remain unchanged
    expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(appliedBefore);
    expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(appliedBefore);
  });

  it("does not change page when unchecking a checkbox that was not applied", async () => {
    navigation.params = new URLSearchParams("page=2");
    navigation.push.mockClear();
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
    });
    const companyCheckbox = screen.getByRole("checkbox", { name: "Company" });
    await user.click(companyCheckbox);
    // Uncheck without applying
    await user.click(companyCheckbox);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
  });

  it("resets applied filter, selection, and panel draft when the view changes", async () => {
    navigation.params = new URLSearchParams("page=2&per_page=10&sort_by=Company&sort_order=asc");
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
      expect(listSpy.mock.calls.at(-1)?.[1]?.perPage).toBe(10);
      expect(listSpy.mock.calls.at(-1)?.[1]?.sort).toEqual({ field: "Company", order: "asc" });
    });
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    await selectFirstFixtureRecordOnCurrentListPage(records, listSpy, user);
    // Choosing another view opens its own address, which carries no filter key.
    navigation.params = new URLSearchParams(navigation.params);
    navigation.params.delete("filter");
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="converted-leads" />);
    await waitFor(() => {
      const query = listSpy.mock.calls.at(-1)?.[1];
      expect(query?.viewId).toBe("converted-leads");
      expect(query?.filters).toBeUndefined();
      expect(query?.page).toBe(1);
      expect(query?.perPage).toBe(10);
      expect(query?.sort).toEqual({ field: "Company", order: "asc" });
    });
    await expectNoTableRowSelection();
    const panel = screen.getByRole("region", { name: "Filter Leads by" });
    const companyCheckbox = within(panel).getByRole("checkbox", { name: "Company" });
    expect(companyCheckbox.getAttribute("aria-checked")).not.toBe("true");
    expect(within(panel).queryByRole("textbox", { name: "Company value" })).toBeNull();
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />);
    await waitFor(() => {
      const query = listSpy.mock.calls.at(-1)?.[1];
      expect(query?.viewId).toBe("all-leads");
      expect(query?.filters).toBeUndefined();
    });
    await expectNoTableRowSelection();
    const panelAgain = screen.getByRole("region", { name: "Filter Leads by" });
    expect(within(panelAgain).queryByRole("textbox", { name: "Company value" })).toBeNull();
  });

  it("shows a validation message and keeps rows when list rejects filters", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const originalList = records.list.bind(records);
    vi.spyOn(records, "list").mockImplementation(async (module, query) => {
      if (query.filters) {
        throw new ValidationError({ filters: ["Invalid filter."] });
      }
      return originalList(module, query);
    });
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const rowsBefore = screen.getAllByRole("row").length;
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid filter.");
    });
    expect(screen.getAllByRole("row").length).toBe(rowsBefore);
  });

  it("shows a validation message and keeps rows and total when count rejects filters", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const originalCount = records.count.bind(records);
    vi.spyOn(records, "count").mockImplementation(async (module, query) => {
      if (query.filters) {
        throw new ValidationError({ filters: ["Invalid count filter."] });
      }
      return originalCount(module, query);
    });
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const rowsBefore = screen.getAllByRole("row").length;
    const totalBefore = document.querySelector("[data-part=total-value]")?.textContent;
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid count filter.");
    });
    expect(screen.getAllByRole("row").length).toBe(rowsBefore);
    expect(document.querySelector("[data-part=total-value]")?.textContent).toBe(totalBefore);
  });

  it("keeps the prior snapshot when list rejects filters after count would succeed", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const originalList = records.list.bind(records);
    const originalCount = records.count.bind(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    let releaseList: () => void = () => {};
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    listSpy.mockImplementation(async (module, query) => {
      if (query.filters) {
        await listGate;
        throw new ValidationError({ filters: ["Invalid list filter."] });
      }
      return originalList(module, query);
    });
    countSpy.mockImplementation(async (module, query) => {
      if (query.filters) return 42;
      return originalCount(module, query);
    });
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const totalBefore = document.querySelector("[data-part=total-value]")?.textContent;
    const baselineIds = await fixturePageRecordIds(records, listSpy);
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(countSpy).toHaveBeenCalledWith(
        "Leads",
        expect.objectContaining({
          filters: {
            field: "Company",
            comparator: "contains",
            value: "Example",
          },
        }),
      );
    });
    const countResult = countSpy.mock.results.at(-1)?.value;
    if (!countResult) throw new Error("Expected count mock result.");
    await countResult;
    await waitFor(() => {
      expect(document.querySelector("[data-part=total-value]")?.textContent).not.toBe("42");
      expect(recordIdsInDomTable()).toEqual(baselineIds);
    });
    releaseList();
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid list filter.");
    });
    expect(document.querySelector("[data-part=total-value]")?.textContent).toBe(totalBefore);
    expect(document.querySelector("[data-part=total-value]")?.textContent).not.toBe("42");
    expect(recordIdsInDomTable()).toEqual(baselineIds);
  });

  it("keeps the prior snapshot when count rejects filters after list would succeed", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const originalList = records.list.bind(records);
    const originalCount = records.count.bind(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    let releaseCount: () => void = () => {};
    const countGate = new Promise<void>((resolve) => {
      releaseCount = resolve;
    });
    listSpy.mockImplementation(async (module, query) => {
      if (query.filters) {
        return {
          records: [],
          page: 1,
          perPage: 30,
          moreRecords: false,
          sort: { field: "id", order: "desc" },
        };
      }
      return originalList(module, query);
    });
    countSpy.mockImplementation(async (module, query) => {
      if (query.filters) {
        await countGate;
        throw new ValidationError({ filters: ["Invalid count filter."] });
      }
      return originalCount(module, query);
    });
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const totalBefore = document.querySelector("[data-part=total-value]")?.textContent;
    const baselineIds = await fixturePageRecordIds(records, listSpy);
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith(
        "Leads",
        expect.objectContaining({
          filters: {
            field: "Company",
            comparator: "contains",
            value: "Example",
          },
        }),
      );
    });
    const listResult = listSpy.mock.results.at(-1)?.value;
    if (!listResult) throw new Error("Expected list mock result.");
    await listResult;
    await waitFor(() => {
      expect(recordIdsInDomTable()).toEqual(baselineIds);
    });
    releaseCount();
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Invalid count filter.");
    });
    expect(document.querySelector("[data-part=total-value]")?.textContent).toBe(totalBefore);
    expect(recordIdsInDomTable()).toEqual(baselineIds);
  });

  it("resets to page 1 when Clear is pressed while the address is on page 2", async () => {
    navigation.params = new URLSearchParams("page=2");
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} viewId="all-leads" />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(2);
    });
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    expect(navigation.push).toHaveBeenCalledTimes(1);
  });

  it("writes session list context for record detail navigation", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const raw = sessionStorage.getItem(recordListContextKey(ctx.orgSlug, "Leads"));
    expect(raw).not.toBeNull();
    if (!raw) throw new Error("Expected list context in session storage.");
    const parsed = JSON.parse(raw) as { listHref: string; recordIds: string[]; viewId: string };
    expect(parsed.viewId).toBe("all-leads");
    expect(parsed.recordIds.length).toBeGreaterThan(0);
    expect(parsed.listHref).toContain("/tab/Leads/list");
  });

  it("remembers the paginated address in the commit that exposes navigation links", async () => {
    navigation.params = new URLSearchParams("per_page=10&page=2");
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, { listUsers: async () => [] });
    let hrefAtFirstCommit: string | undefined;
    const readAtFirstCommit = () => {
      if (!screen.queryByRole("link", { name: "Create Lead" })) return;
      if (hrefAtFirstCommit === undefined) {
        hrefAtFirstCommit = readRecordListContext(ctx.orgSlug, "Leads")?.listHref ?? "";
      }
    };
    render(
      <Profiler id="paginated-list" onRender={readAtFirstCommit}>
        <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />
      </Profiler>,
      { wrapper: wrapper(service) },
    );
    await screen.findByRole("link", { name: "Create Lead" });
    expect(hrefAtFirstCommit).toBe(`/crm/${ctx.orgSlug}/tab/Leads/list?page=2&per_page=10`);
  });

  it("shows the selection bar and restores the toolbar after Clear", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const { selectedName } = await firstFixtureRecordOnCurrentListPage(records, listSpy);
    await user.click(rowSelectCheckboxForRecordName(selectedName));
    expect((rowSelectCheckboxForRecordName(selectedName) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Filter" })).toBeTruthy();
    expectRowSelectUnchecked(selectedName);
    expect(screen.queryByText("1 Record Selected.")).toBeNull();
  });

  it("clears selection when the list page changes", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const firstRow = screen.getAllByRole("checkbox", { name: /Select / })[1];
    if (!firstRow) throw new Error("Expected a row checkbox.");
    await user.click(firstRow);
    expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    navigation.params = new URLSearchParams("page=2&per_page=10");
    rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />);
    await waitFor(() => {
      expect(screen.queryByText(/Record Selected/)).toBeNull();
      expect(screen.getByRole("button", { name: "Filter" })).toBeTruthy();
    });
  });

  it("deletes selected records after confirmation with the selected ids", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    const deleteSpy = vi.spyOn(records, "delete");
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const listQuery = listSpy.mock.calls.at(-1)?.[1];
    if (!listQuery) throw new Error("Expected list query.");
    const page = await records.list("Leads", listQuery);
    const selected = page.records.slice(0, 2);
    const expectedIds = selected.map((record) => record.id);
    const deletedNames = selected.map((record) => String(record.fields.Full_Name ?? ""));
    const listCallsBefore = listSpy.mock.calls.length;
    const rows = screen.getAllByRole("checkbox", { name: /Select / });
    const first = rows[1];
    const second = rows[2];
    if (!first || !second) throw new Error("Expected row checkboxes.");
    await user.click(first);
    await user.click(second);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/^Note: related records will also be deleted/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("Leads", expectedIds);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(listCallsBefore);
    });
    for (const name of deletedNames) {
      if (!name) continue;
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
  });

  it("keeps the delete dialog open and selection when delete fails", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    vi.spyOn(records, "delete").mockRejectedValueOnce(new Error("Server error"));
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const firstRow = screen.getAllByRole("checkbox", { name: /Select / })[1];
    if (!firstRow) throw new Error("Expected a row checkbox.");
    await user.click(firstRow);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Server error");
    });
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("1 Record Selected.")).toBeTruthy();
  });

  it("keeps mixed selection and records unchanged when a locked record rejects delete", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    const pageIds = await fixturePageRecordIds(records, listSpy);
    const pageRecords = await Promise.all(pageIds.map((id) => records.get("Leads", id)));
    const locked = pageRecords.find((record) => record.fields.Locked__s === true);
    const unlocked = pageRecords.find((record) => record.fields.Locked__s !== true);
    if (!locked || !unlocked) throw new Error("Expected locked and writable rows.");
    const checkboxes = [unlocked, locked].map(
      (record) =>
        rowSelectCheckboxForRecordName(String(record.fields.Full_Name)) as HTMLInputElement,
    );
    for (const checkbox of checkboxes) await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "cannot delete record that is not approved yet",
      );
    });
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("2 Records Selected.")).toBeTruthy();
    for (const record of [unlocked, locked]) {
      expect(await records.get("Leads", record.id)).toEqual(record);
    }
    for (const checkbox of checkboxes) expect(checkbox.checked).toBe(true);
  });

  it("navigates to the previous page when every row on the page is deleted", async () => {
    navigation.params = new URLSearchParams("page=2&per_page=10");
    const records = createFixtureRecordService(ctx);
    // Newly created rows sort before the seed and are writable. Both pages
    // contain only these rows, so this exercises successful page deletion.
    for (let index = 0; index < 20; index++) {
      await records.create("Leads", { Last_Name: `Pagination ${index}`, Company: "Example" });
    }
    const listSpy = vi.spyOn(records, "list");
    const deleteSpy = vi.spyOn(records, "delete");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const pageIds = await fixturePageRecordIds(records, listSpy);
    expect(pageIds).toHaveLength(10);
    for (const id of pageIds) {
      expect((await records.get("Leads", id)).fields.Locked__s).not.toBe(true);
    }
    await user.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(navigation.push).toHaveBeenCalled();
    });
    expect(deleteSpy).toHaveBeenCalledWith("Leads", pageIds);
    for (const id of pageIds) {
      await expect(records.get("Leads", id)).rejects.toBeInstanceOf(NotFoundError);
    }
    const lastHref = navigation.push.mock.calls.at(-1)?.[0] as string;
    expect(lastHref).toContain("page=1");
  });

  it("mass-updates selected records and clears selection on success", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [
        { userId: ctx.userId, name: "User", email: "u@example.test" },
        { userId: "user-2", name: "Other", email: "o@example.test" },
      ],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const listQuery = listSpy.mock.calls.at(-1)?.[1];
    if (!listQuery) throw new Error("Expected list query.");
    const page = await records.list("Leads", listQuery);
    const ids = page.records.slice(0, 2).map((record) => record.id);
    const rows = screen.getAllByRole("checkbox", { name: /Select / });
    await user.click(rows[1] as HTMLElement);
    await user.click(rows[2] as HTMLElement);
    const listCallsBefore = listSpy.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Mass Update" }));
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(screen.getByRole("option", { name: "Lead Source" }));
    await user.click(screen.getByRole("button", { name: "Lead Source" }));
    await user.click(screen.getByRole("option", { name: "Advertisement" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(massSpy).toHaveBeenCalledWith("Leads", ids, { Lead_Source: "Advertisement" });
    });
    await waitFor(() => {
      expect(screen.queryByText(/Record Selected/)).toBeNull();
    });
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(listCallsBefore);
    });
  });

  it("changes owner for selected records from the Actions menu", async () => {
    navigation.params = new URLSearchParams("per_page=10");
    const records = createFixtureRecordService(ctx, {
      listMemberIds: async () => [ctx.userId, "batch-owner"],
    });
    const ownerSpy = vi.spyOn(records, "changeOwner");
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [
        { userId: ctx.userId, name: "User", email: "u@example.test" },
        { userId: "batch-owner", name: "Batch Owner", email: "batch@example.test" },
      ],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const listQuery = listSpy.mock.calls.at(-1)?.[1];
    if (!listQuery) throw new Error("Expected list query.");
    const page = await records.list("Leads", listQuery);
    const ids = page.records.slice(0, 2).map((record) => record.id);
    const rows = screen.getAllByRole("checkbox", { name: /Select / });
    await user.click(rows[1] as HTMLElement);
    await user.click(rows[2] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Change Owner" }));
    await user.click(screen.getByRole("button", { name: "Lead Owner" }));
    await user.click(screen.getByRole("option", { name: /Batch Owner/ }));
    await user.click(screen.getByRole("button", { name: "Change Owner" }));
    await waitFor(() => {
      expect(ownerSpy).toHaveBeenCalledWith("Leads", ids, "batch-owner");
    });
    await waitFor(() => {
      expect(screen.queryByText(/Record Selected/)).toBeNull();
    });
  });

  it("passes list query fields and paging from the address", async () => {
    navigation.params = new URLSearchParams("page=2&per_page=10&sort_by=Company&sort_order=asc");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      const query = listSpy.mock.calls.at(-1)?.[1];
      expect(query?.viewId).toBe("all-leads");
      expect(query?.page).toBe(2);
      expect(query?.perPage).toBe(10);
      expect(query?.sort).toEqual({ field: "Company", order: "asc" });
      expect(query?.fields).toEqual([
        "Full_Name",
        "Company",
        "Email",
        "Phone",
        "Lead_Source",
        "Owner",
        // For the mark of locked rows.
        "Locked__s",
        // What the name is made of: the list leaves the salutation out.
        "Salutation",
        "First_Name",
        "Last_Name",
      ]);
    });
  });

  it("restricts list and count with the letter chosen in the header", async () => {
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
    await pickLetter(user, "L");
    await waitFor(() => {
      const leaf = { field: "Full_Name", comparator: "starts_with", value: "L" };
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(leaf);
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(leaf);
    });
    expect(letterControl().textContent).toBe("L");
  });

  it("drops the letter criterion when All is chosen again", async () => {
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    await pickLetter(user, "S");
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
    });
    await pickLetter(user, "All");
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeUndefined();
    });
    expect(letterControl().textContent).toBe("All");
  });

  it("combines the letter with the applied panel filter in one and-group", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const countSpy = vi.spyOn(records, "count");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
        field: "Company",
        comparator: "contains",
        value: "Example",
      });
    });
    await pickLetter(user, "L");
    const group = {
      groupOperator: "and",
      group: [
        { field: "Company", comparator: "contains", value: "Example" },
        { field: "Full_Name", comparator: "starts_with", value: "L" },
      ],
    };
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(group);
      expect(countSpy.mock.calls.at(-1)?.[1]?.filters).toEqual(group);
    });
  });

  it("keeps the letter when the panel is cleared", async () => {
    const records = createFixtureRecordService(ctx);
    const config = await leadsConfigWithFilters(records);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    await user.click(screen.getByRole("checkbox", { name: "Company" }));
    await user.type(screen.getByRole("textbox", { name: "Company value" }), "Example");
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await pickLetter(user, "S");
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
        groupOperator: "and",
        group: [
          { field: "Company", comparator: "contains", value: "Example" },
          { field: "Full_Name", comparator: "starts_with", value: "S" },
        ],
      });
    });
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toEqual({
        field: "Full_Name",
        comparator: "starts_with",
        value: "S",
      });
    });
    expect(letterControl().textContent).toBe("S");
  });

  it("starts the letter filter on page 1 and clears the row selection", async () => {
    navigation.params = new URLSearchParams("page=2");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    const rowSelect = screen.getAllByRole("checkbox", { name: /Select / })[1];
    if (!rowSelect) throw new Error("Expected a row selection checkbox.");
    await user.click(rowSelect);
    await waitFor(() => {
      expect(screen.getByText("1 Record Selected.")).toBeTruthy();
    });
    await pickLetter(user, "L");
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.page).toBe(1);
    });
    await waitFor(() => {
      expect(screen.queryByText("1 Record Selected.")).toBeNull();
    });
    expect(navigation.push).toHaveBeenCalled();
  });

  it("returns the letter to All when the view changes", async () => {
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} viewId="all-leads" />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });
    await pickLetter(user, "L");
    await waitFor(() => {
      expect(listSpy.mock.calls.at(-1)?.[1]?.filters).toBeTruthy();
    });
    rerender(
      <ModuleListScreen
        orgSlug={ctx.orgSlug}
        config={leadsListPageConfig}
        viewId="converted-leads"
      />,
    );
    await waitFor(() => {
      const query = listSpy.mock.calls.at(-1)?.[1];
      expect(query?.viewId).toBe("converted-leads");
      expect(query?.filters).toBeUndefined();
    });
    expect(letterControl().textContent).toBe("All");
  });

  it("stores a page-size choice, puts it in the address and starts at page 1", async () => {
    const user = userEvent.setup();
    navigation.params = new URLSearchParams("page=2&sort_by=Company&sort_order=asc");
    const { perPageSizesRequested } = screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());

    await openViewSubmenu(user, "Records Per Page 30");
    await user.click(screen.getByRole("menuitemradio", { name: "20" }));

    const href = navigation.push.mock.calls.at(-1)?.[0] ?? "";
    const params = new URLSearchParams(String(href).split("?")[1] ?? "");
    expect(params.get("per_page")).toBe("20");
    expect(params.get("page")).toBeNull();
    expect(params.get("sort_by")).toBe("Company");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(perPageSizesRequested()).toContain(20);
  });

  it("uses the stored page size when the address carries no per_page", async () => {
    const user = userEvent.setup();
    screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());
    await openViewSubmenu(user, "Records Per Page 30");
    await user.click(screen.getByRole("menuitemradio", { name: "20" }));

    cleanup();
    navigation.params = new URLSearchParams();
    const again = screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());
    // The settings come with the views, so the rows are asked for only once.
    expect(again.perPageSizesRequested()).toEqual([20]);

    await openViewSubmenu(user, "Records Per Page 20");
    expect(screen.getByRole("menuitemradio", { name: "20" }).getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("truncates cell text when Clip Text is chosen", async () => {
    const user = userEvent.setup();
    screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());

    const wrapped = document.querySelector("[data-part=row] [data-part=value]");
    expect(wrapped?.className).toContain("whitespace-normal");

    await openViewSubmenu(user, "View Mode Wrap Text");
    await user.click(screen.getByRole("menuitemradio", { name: "Clip Text" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const truncated = document.querySelector("[data-part=row] [data-part=value]");
    expect(truncated?.className).toContain("truncate");
    expect(truncated?.className).not.toContain("whitespace-normal");

    cleanup();
    screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());
    expect(document.querySelector("[data-part=row] [data-part=value]")?.className).toContain(
      "truncate",
    );
  });

  it("writes the column header sort into the address and starts on page one", async () => {
    navigation.params = new URLSearchParams("page=2&per_page=10");
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await waitFor(() => {
      expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: "Company column options" }));
    await user.click(screen.getByRole("menuitem", { name: "Desc" }));

    await waitFor(() => {
      const href = navigation.push.mock.calls.at(-1)?.[0] ?? "";
      expect(String(href)).toContain("sort_by=Company");
      const params = new URL(String(href), "http://localhost").searchParams;
      expect(params.get("sort_order")).toBe("desc");
      expect(params.get("page")).toBeNull();
      expect(params.get("per_page")).toBe("10");
    });
  });

  it("shows the configured linkFieldLabel in the table column header", async () => {
    screenWithFixture();
    await waitFor(() => expect(screen.getByRole("table", { name: "Records" })).toBeTruthy());
    expect(screen.getByRole("columnheader", { name: "Lead Name" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Full Name" })).toBeNull();
  });
});

it("does not persist placeholder records under the next page URL", async () => {
  navigation.params = new URLSearchParams("per_page=10");
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const originalList = service.list.bind(service);
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(service, "list").mockImplementation(async (module, query) => {
    if (query.page === 2) await pending;
    return originalList(module, query);
  });
  const content = <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />;
  const { rerender } = render(content, { wrapper: wrapper(service) });
  const key = recordListContextKey(ctx.orgSlug, "Leads");
  await waitFor(() => expect(sessionStorage.getItem(key)).not.toBeNull());
  const previous = sessionStorage.getItem(key);
  navigation.params = new URLSearchParams("per_page=10&page=2");
  rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />);
  await waitFor(() =>
    expect(service.list).toHaveBeenCalledWith("Leads", expect.objectContaining({ page: 2 })),
  );
  expect(sessionStorage.getItem(key)).toBe(previous);
  await act(async () => {
    release?.();
    await pending;
  });
  await waitFor(() => {
    const context = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    expect(context.page).toBe(2);
    expect(context.listHref).toContain("page=2");
    expect(context.recordIds).not.toEqual(JSON.parse(previous ?? "{}").recordIds);
  });
});

it("clears explicit sort parameters when None is applied", async () => {
  navigation.params = new URLSearchParams("sort_by=Company&sort_order=desc");
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Sort" }));
  screen.getByRole("button", { name: /Sort By/ }).focus();
  await user.keyboard("{Enter}");
  screen.getByRole("option", { name: "None" }).focus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(navigation.params.has("sort_by")).toBe(false);
  expect(navigation.params.has("sort_order")).toBe(false);
});

it("uses URL presentation state for configured boards and remembers the choice", async () => {
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const config = {
    ...leadsListPageConfig,
    defaultPresentation: "board" as const,
    board: () => ({
      columns: [{ key: "test", label: "Test stage", count: 0, cards: [] }],
      createLabel: "Create Record",
      onCreate: vi.fn(),
      onMove: vi.fn(),
    }),
  };
  const { rerender } = render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("region", { name: "Test stage" });
  expect(screen.queryByRole("table", { name: "Records" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Kanban presentation" }).getAttribute("aria-pressed"),
  ).toBe("true");
  await userEvent.click(screen.getByRole("button", { name: "List presentation" }));
  expect(navigation.push).toHaveBeenLastCalledWith(expect.stringContaining("presentation=table"));
  rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />);
  await screen.findByRole("table", { name: "Records" });
  await userEvent.click(screen.getByRole("button", { name: "Kanban presentation" }));
  rerender(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />);
  await screen.findByRole("region", { name: "Test stage" });
  // Without the address the last choice in the module decides.
  navigation.params = new URLSearchParams();
  rerender(
    <ModuleListScreen
      orgSlug={ctx.orgSlug}
      config={{ ...config, defaultPresentation: "table" as const }}
    />,
  );
  await screen.findByRole("region", { name: "Test stage" });
  // A presentation the module does not have is not shown, whatever the address says.
  rerender(
    <ModuleListScreen
      orgSlug={ctx.orgSlug}
      config={{ ...config, defaultPresentation: "table" as const, presentations: ["table"] }}
    />,
  );
  await screen.findByRole("table", { name: "Records" });
});

it("opens the row's own menu, whose tools work on that row alone", async () => {
  const user = userEvent.setup();
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
  });
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });
  const more = screen.getAllByRole("button", { name: "Record actions" })[0];
  if (!more) throw new Error("No row menu");
  await user.click(more);
  expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
    "Edit",
    "Send Email",
    "Create Task",
    "Add Tags",
    "Change Owner",
    "Delete",
    "Copy URL",
    "More…",
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(document.querySelector("[data-selection-bar]")).toBeNull();
});

describe("activity flags of a list", () => {
  it.each([
    leadsListPageConfig,
    contactsListPageConfig,
    accountsListPageConfig,
    { ...dealsListPageConfig, defaultPresentation: "table" as const },
  ])("come with the list itself and lead to the activity: $module", async (config) => {
    // Linked seed activities target the oldest parent records.
    navigation.params = new URLSearchParams("per_page=100&page=3");
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, { listUsers: async () => [] });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    const query = listSpy.mock.calls.find(([module]) => module === config.module)?.[1];
    expect(query?.includeActivitySummary).toBe(true);
    const flags = await screen.findAllByRole("link", { name: /^Open / });
    expect(flags[0]?.getAttribute("href")).toMatch(/\/tab\/(Tasks|Events|Calls|Appointments__s)\//);
    expect(flags[0]?.title).toMatch(/ – (overdue|today|upcoming)$/);
  });
  it("are not asked for in a module without activities", async () => {
    const records = createFixtureRecordService(ctx);
    const listSpy = vi.spyOn(records, "list");
    const service = createClientRecordService(records, { listUsers: async () => [] });
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={tasksListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    expect(listSpy.mock.calls[0]?.[1]).not.toHaveProperty("includeActivitySummary");
  });
});

it("applies and clears activities system filter on module list", async () => {
  const records = createFixtureRecordService(ctx);
  const config = await leadsConfigWithFilters(records);
  const listSpy = vi.spyOn(records, "list");
  const countSpy = vi.spyOn(records, "count");
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const user = userEvent.setup();

  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });

  const activitiesCheckbox = screen.getByRole("checkbox", { name: "Activities" });
  await user.click(activitiesCheckbox);

  const overdueRadio = screen.getByRole("radio", { name: "Overdue" });
  await user.click(overdueRadio);

  await user.click(screen.getByRole("button", { name: "Apply Filter" }));

  await waitFor(() => {
    const listQuery = listSpy.mock.calls.at(-1)?.[1];
    const countQuery = countSpy.mock.calls.at(-1)?.[1];
    expect(listQuery?.activityFilter).toEqual({ choice: "overdue" });
    expect(countQuery?.activityFilter).toEqual({ choice: "overdue" });
  });

  await user.click(screen.getByRole("button", { name: "Clear" }));

  await waitFor(() => {
    const listQuery = listSpy.mock.calls.at(-1)?.[1];
    const countQuery = countSpy.mock.calls.at(-1)?.[1];
    expect(listQuery?.activityFilter).toBeUndefined();
    expect(countQuery?.activityFilter).toBeUndefined();
  });
});

it("navigates to Manage Tags when Manage Tags is clicked in Actions menu", async () => {
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const user = userEvent.setup();

  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });

  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Manage Tags" }));

  expect(navigation.push).toHaveBeenCalledWith(`/crm/${ctx.orgSlug}/tab/Leads/tags`);
});

it("navigates to Drafts when Drafts is clicked in Actions menu", async () => {
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const user = userEvent.setup();

  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });

  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Drafts" }));

  expect(navigation.push).toHaveBeenCalledWith(`/crm/${ctx.orgSlug}/tab/Leads/drafts`);
});

it("requests the hidden all-day field for Meetings without adding a visible column", async () => {
  const records = createFixtureRecordService(ctx);
  const listSpy = vi.spyOn(records, "list");
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
  });
  render(
    <ModuleListScreen
      orgSlug={ctx.orgSlug}
      config={{
        ...meetingsListPageConfig,
        paths: {
          ...meetingsListPageConfig.paths,
          record: (slug, _module, id) => `/crm/${slug}/tab/Meetings/${id}`,
        },
      }}
    />,
    {
      wrapper: wrapper(service),
    },
  );
  await screen.findByRole("table", { name: "Records" });
  await waitFor(() => expect(listSpy.mock.calls.at(-1)?.[1]?.fields).toContain("All_day"));
  expect(screen.queryByRole("columnheader", { name: "All day" })).toBeNull();
  expect(screen.getAllByRole("link", { name: "Edit record" })[0]?.getAttribute("href")).toMatch(
    /\/tab\/Meetings\/[^/]+\/edit$/,
  );
});

it("keeps system filters in list/count queries across panel toggles and clears them", async () => {
  const records = createFixtureRecordService(ctx);
  const config = {
    ...leadsListPageConfig,
    filterGroups: [
      {
        id: "system",
        label: "System Defined Filters",
        items: [{ id: "locked", label: "Locked", systemEditor: "locked" as const }],
      },
    ],
  };
  const listSpy = vi.spyOn(records, "list");
  const countSpy = vi.spyOn(records, "count");
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "user@example.test" }],
  });
  const user = userEvent.setup();
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, { wrapper: wrapper(service) });
  await screen.findByRole("table", { name: "Records" });
  await user.click(screen.getByRole("checkbox", { name: "Locked" }));
  await user.click(screen.getByRole("button", { name: "Apply Filter" }));
  await waitFor(() => {
    expect(listSpy.mock.calls.at(-1)?.[1]?.systemFilters).toEqual({ locked: { locked: true } });
    expect(countSpy.mock.calls.at(-1)?.[1]?.systemFilters).toEqual({ locked: { locked: true } });
  });
  await user.click(screen.getByRole("button", { name: "Filter" }));
  await user.click(screen.getByRole("button", { name: "Filter" }));
  expect((screen.getByRole("checkbox", { name: "Locked" }) as HTMLInputElement).checked).toBe(true);
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await waitFor(() => {
    expect(listSpy.mock.calls.at(-1)?.[1]?.systemFilters).toBeUndefined();
    expect(countSpy.mock.calls.at(-1)?.[1]?.systemFilters).toBeUndefined();
  });
});

it("offers an effective custom column and filters retired fields without editing the saved view", async () => {
  const user = userEvent.setup();
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
  });
  const baseline = await records.getModule("Leads");
  const source = baseline.fields.find((field) => field.apiName === "Company");
  if (!source) throw new Error("Missing fixture field.");
  vi.spyOn(service, "getModule").mockResolvedValue({
    ...baseline,
    fields: [
      ...baseline.fields.filter((field) => field.apiName !== "Email"),
      { ...source, apiName: "Custom_Text", label: "Custom Text" },
    ],
  });
  const getView = vi.spyOn(service, "getView");
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });
  expect(screen.queryByRole("columnheader", { name: /^Email/ })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Custom Text" })).toBeTruthy();
  const trigger = screen.getByRole("button", { name: "View Settings" });
  trigger.focus();
  await user.keyboard("{Enter}");
  const manage = screen.getByRole("menuitem", { name: "Manage Columns" });
  manage.focus();
  await user.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "Manage Columns Leads" });
  expect(within(dialog).queryByRole("checkbox", { name: "Email" })).toBeNull();
  await user.click(within(dialog).getByRole("checkbox", { name: "Custom Text" }));
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await screen.findByRole("columnheader", { name: /Custom Text/ });
  const originalView = await getView.mock.results[0]?.value;
  expect(originalView?.columns).not.toContain("Custom_Text");
});

it.each([
  {
    config: leadsListPageConfig,
    works: [
      ...["Create Task", "Change Owner", "Cadences", "Add to Campaigns", "Mass Convert"],
      ...["Mail Merge", "Run Macro"],
    ],
    absent: [],
  },
  {
    config: accountsListPageConfig,
    works: ["Create Task", "Change Owner", "Cadences", "Mail Merge"],
    absent: ["Mass Convert", "Add to Campaigns", "Run Macro"],
  },
  {
    config: meetingsListPageConfig,
    works: ["Change Owner", "Delete"],
    absent: [
      "Mass Convert",
      "Add to Campaigns",
      "Create Task",
      "Cadences",
      "Mail Merge",
      "Run Macro",
    ],
  },
])("offers only fitting actions for selected $config.module", async ({ config, works, absent }) => {
  const user = userEvent.setup();
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [],
  });
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={config} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });
  const [first] = tableRowSelectCheckboxes().slice(1);
  if (!first) throw new Error("Expected a row.");
  await user.click(first);
  expect(screen.getByRole("button", { name: "Tags" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  for (const name of works)
    expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBeNull();
  for (const name of absent) expect(screen.queryByRole("menuitem", { name })).toBeNull();
});

it("keeps the chosen columns of a view after a reload", async () => {
  const user = userEvent.setup();
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [],
  });
  const open = () =>
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(keepingSettings(service)),
    });
  open();
  await screen.findByRole("table", { name: "Records" });
  expect(screen.queryByRole("columnheader", { name: /^Fax/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "View Settings" }));
  await user.click(await screen.findByRole("menuitem", { name: "Manage Columns" }));
  const dialog = await screen.findByRole("dialog", { name: "Manage Columns Leads" });
  await user.click(within(dialog).getByRole("checkbox", { name: "Fax" }));
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await screen.findByRole("columnheader", { name: /^Fax/ });

  cleanup();
  open();
  expect(await screen.findByRole("columnheader", { name: /^Fax/ })).toBeTruthy();
});

it("opens the filter pane the way the person left it", async () => {
  const user = userEvent.setup();
  screenWithFixture();
  await screen.findByRole("table", { name: "Records" });
  const toggle = () => document.querySelector<HTMLElement>("[data-list-toolbar] [aria-pressed]");
  expect(toggle()?.ariaPressed).toBe("true");
  await user.click(toggle() as HTMLElement);
  await waitFor(() => expect(toggle()?.ariaPressed).toBe("false"));
  cleanup();
  screenWithFixture();
  await screen.findByRole("table", { name: "Records" });
  expect(toggle()?.ariaPressed).toBe("false");
});

it("opens the pages of the mass actions; campaigns ask for ticked records first", async () => {
  const user = userEvent.setup();
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [],
  });
  render(
    <ToastProvider>
      <ModuleListScreen orgSlug={ctx.orgSlug} config={contactsListPageConfig} />
    </ToastProvider>,
    { wrapper: wrapper(service) },
  );
  await screen.findByRole("table", { name: "Records" });
  const choose = async (name: string) => {
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name }));
  };
  for (const [name, type] of [
    ["Mass Transfer", "mass_transfer"],
    ["Mass Delete", "mass_delete"],
    ["Mass Update", "mass_update"],
  ] as const) {
    await choose(name);
    expect(navigation.push).toHaveBeenLastCalledWith(
      `/crm/${ctx.orgSlug}/tab/Contacts/actions/mass-tools?type=${type}`,
    );
  }
  await choose("Add to Campaigns");
  expect(await screen.findAllByText("Select records first")).toHaveLength(1);
});

it("opens View Settings and the column dialog on a screen with the inventory chrome", async () => {
  const user = userEvent.setup();
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  render(<ModuleListScreen orgSlug={ctx.orgSlug} config={accountsListPageConfig} />, {
    wrapper: wrapper(service),
  });
  await screen.findByRole("table", { name: "Records" });
  const trigger = screen.getByRole("button", { name: "View Settings" });
  expect(trigger.closest("[data-later-module]")).toBeNull();
  await user.click(trigger);
  await user.click(await screen.findByRole("menuitem", { name: "Manage Columns" }));
  expect(await screen.findByRole("dialog", { name: /^Manage Columns/ })).toBeTruthy();
});

describe("presentations of a list", () => {
  it("turns to the page of the first split view and changes nothing until it is saved", async () => {
    const user = userEvent.setup();
    let views: object[] = [];
    vi.stubGlobal("fetch", async () => Response.json({ data: { views, defaultId: null } }));
    try {
      const service = createClientRecordService(createFixtureRecordService(ctx), {
        listUsers: async () => [],
      });
      render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
        wrapper: wrapper(service),
      });
      const split = await screen.findByRole("button", { name: "Split presentation" });
      await user.click(split);
      await waitFor(() =>
        expect(navigation.push).toHaveBeenLastCalledWith(
          `/crm/${ctx.orgSlug}/tab/Leads/split-views/create`,
        ),
      );
      views = [{ id: "one", name: "One", basis: "criteria", parts: [] }];
      await user.click(split);
      await waitFor(() =>
        expect(navigation.push).toHaveBeenLastCalledWith(
          expect.stringContaining("presentation=split"),
        ),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens each one with the page, order and filter of the list", async () => {
    navigation.params = new URLSearchParams("per_page=10&page=2&sort_by=Company&sort_order=desc");
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, { listUsers: async () => [] });
    const list = vi.spyOn(service, "list");
    const screenOf = () => <ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />;
    const { rerender } = render(screenOf(), { wrapper: wrapper(service) });
    await screen.findByRole("table", { name: "Records" });
    const user = userEvent.setup();
    const open = async (name: string) => {
      await user.click(screen.getByRole("button", { name: `${name} presentation` }));
      rerender(screenOf());
      const [, query] = list.mock.lastCall ?? [];
      expect(query).toMatchObject({
        page: 2,
        perPage: 10,
        sort: { field: "Company", order: "desc" },
      });
    };
    await open("Sheet");
    await screen.findByRole("grid", { name: "Leads" });
    expect(screen.getAllByRole("rowheader")[0]?.textContent).toMatch(/Lead 240$/);
    await open("Timeline");
    await screen.findByRole("region", { name: "Leads timeline" });
    await open("Chart");
    await screen.findByRole("region", { name: "Leads chart" });
    expect(screen.getByRole("button", { name: "Sort" }).hasAttribute("disabled")).toBe(true);
  });

  it("remembers resized filter width, animates only on user toggle, and shows phone call buttons in Leads", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, { listUsers: async () => [] });
    const first = render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });

    // Populated phone cells render the handset call button at once in Leads.
    expect(screen.getAllByRole("button", { name: "Call" }).length).toBeGreaterThan(0);

    // No animation on initial load.
    const body = document.querySelector(".module-list-body") as HTMLElement;
    expect(body.getAttribute("data-filter-open")).toBe("true");
    expect(body.getAttribute("data-filter-animated")).toBeNull();
    expect(body.style.getPropertyValue("--filter-panel-width")).toBe("202px");

    // Dragging the filter edge updates live width without triggering the open/close slide animation.
    const handle = screen.getByRole("separator", { name: "Width of the filter panel" });
    fireEvent.pointerDown(handle, { button: 0, clientX: 202 });
    fireEvent.pointerMove(handle, { clientX: 262 });
    expect(body.style.getPropertyValue("--filter-panel-width")).toBe("262px");
    expect(body.getAttribute("data-filter-animated")).toBeNull();
    fireEvent.pointerUp(handle);
    expect(body.style.getPropertyValue("--filter-panel-width")).toBe("262px");

    // User toggling the filter panel enables the 0.1s margin animation.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(body.getAttribute("data-filter-open")).toBe("false");
    expect(body.getAttribute("data-filter-animated")).toBe("true");
    expect(screen.queryByRole("region", { name: "Filter Leads by" })).toBeNull();

    // Remounting keeps the remembered browser width.
    first.unmount();
    render(<ModuleListScreen orgSlug={ctx.orgSlug} config={leadsListPageConfig} />, {
      wrapper: wrapper(service),
    });
    await screen.findByRole("table", { name: "Records" });
    const remountedBody = document.querySelector(".module-list-body") as HTMLElement;
    expect(remountedBody.style.getPropertyValue("--filter-panel-width")).toBe("262px");
  });
});
