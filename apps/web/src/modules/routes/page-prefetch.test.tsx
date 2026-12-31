import { type AccessSnapshot, standardPermissions } from "@crm/core/access";
import { formatDateTime } from "@crm/core/format";
import type { ListResult, OrgContext, RecordData, ViewUserState } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { useQueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { createPageTitleSlot, PageTitleSlotContext } from "@/components/shell/page-title";
import { LanguageProvider } from "@/i18n/client-provider";
import type { ApiFetchOptions } from "@/lib/api/client/fetch";
import { useModule, useRecord } from "@/lib/api/client/hooks";
import { createHttpRecordService } from "@/lib/api/client/http-record-service";
import { PageHydration } from "@/lib/api/client/page-hydration";
import { ApiProvider } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { createPageRecordService } from "@/lib/api/page-record-service";
import { encodeField, encodeLayout, encodeModule } from "@/lib/api/wire/codec";
import { moduleRecordPath, routeSearchParams } from "@/lib/crm-paths";
import { FormatProvider, useFormat } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { NO_LIST_FILTER, writeListFilter } from "@/lib/records/list-filter-state";
import { moduleEntry } from "../directory";
import { leadsScreenDefinition } from "../leads/definition";
import { ModuleListClient } from "../module-list-client";
import type { ModulePage } from "../module-route";
import { definitionProvider } from "../page-definition";
import { ListPage } from "../pages/list";
import { prefetchModuleList } from "./list-prefetch";
import { prefetchModuleRecord } from "./record-prefetch";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
const sources = vi.hoisted(() => ({
  getPageRecords: vi.fn(),
  snapshot: vi.fn(),
  viewStates: vi.fn<() => Promise<readonly ViewUserState[]>>(async () => []),
  canvas: undefined as string | undefined,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: sources.canvas }) }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => navigation.params,
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<object>()),
  getAccessSnapshot: sources.snapshot,
}));
vi.mock("@crm/core", async (original) => ({
  ...(await original<object>()),
  listMembers: async () => [],
  listFormerMembers: async () => [],
}));
vi.mock("@crm/core/records/view-states", async (original) => ({
  ...(await original<object>()),
  viewUserStates: { list: sources.viewStates },
}));
vi.mock("@/lib/records", () => ({ getPageRecords: sources.getPageRecords }));
vi.mock("@/lib/access/pickable-users", () => ({
  pickableUserIds: async () => null,
  functionUsers: async () => [],
}));
vi.mock("@/lib/customization", () => ({
  getCustomizationService: () => ({ prepare: async () => ({ capabilities: () => ({}) }) }),
}));
vi.mock("@/lib/canvas", () => ({
  getCanvas: () => ({ recordDesign: async () => null }),
  recordDesignPermission: { module: "$module", action: "view" },
}));

const context: OrgContext = {
  orgId: "prefetch-test",
  orgSlug: "prefetch-test",
  orgName: "Prefetch Test",
  userId: "reader",
  role: "admin",
};
const name = "Leads";
const module = moduleEntry(name);
if (!module) throw new Error("Missing module fixture");
const format = { ...DEFAULT_FORMAT, timeZone: "Asia/Tokyo", language: "tr" as const };

function fixture(query: ModulePage["query"] = {}, route: Partial<ModulePage["route"]> = {}) {
  const records = createFixtureRecordService(context);
  sources.getPageRecords.mockReturnValue(records);
  sources.snapshot.mockResolvedValue({ profileKind: "administrator" });
  sources.viewStates.mockResolvedValue([]);
  sources.canvas = JSON.stringify([context.userId]);
  navigation.params = routeSearchParams(query);
  const page: ModulePage = {
    context,
    module: module as NonNullable<typeof module>,
    route: { orgSlug: context.orgSlug, moduleTab: name, ...route },
    query,
  };
  return { page, records };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it("hydrates the addressed list, including its page and sort, without another list read", async () => {
  const { page, records } = fixture(
    { page: "2", per_page: "10", sort_by: "Company", sort_order: "asc" },
    { viewId: "all-leads" },
  );
  const serverList = vi.spyOn(records, "list");
  const state = await prefetchModuleList(page);
  expect(state?.queries.length).toBeGreaterThan(0);
  expect(serverList).toHaveBeenCalledTimes(1);
  expect(serverList).toHaveBeenCalledWith(
    name,
    expect.objectContaining({
      viewId: "all-leads",
      page: 2,
      perPage: 10,
      sort: { field: "Company", order: "asc" },
      includeActivitySummary: true,
    }),
  );

  const browser = createPageRecordService(context);
  const browserList = vi.spyOn(browser, "list");
  const browserCount = vi.spyOn(browser, "count");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  render(
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      {state && (
        <PageHydration state={state} renderedAt={Date.now()}>
          <ModuleListClient
            orgSlug={context.orgSlug}
            definition={leadsScreenDefinition}
            viewId="all-leads"
          />
        </PageHydration>
      )}
    </ApiProvider>,
  );
  expect(await screen.findByRole("table", { name: "Records" })).toBeTruthy();
  expect(browserList).not.toHaveBeenCalled();
  expect(browserCount).not.toHaveBeenCalled();
});

it("renders one table with rows in the document and keeps that table during hydration", async () => {
  const { page } = fixture();
  const state = await prefetchModuleList(page);
  if (!state) throw new Error("Expected a prefetched list");
  const snapshot = state.queries.find(({ queryKey }) => queryKey[4] === "list")?.state.data as
    | ListResult
    | undefined;
  if (!snapshot?.records.length) throw new Error("Expected prefetched rows");
  const browser = createPageRecordService(context);
  const list = vi.spyOn(browser, "list");
  const Screens = definitionProvider(leadsScreenDefinition);
  const slot = createPageTitleSlot();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const tree = (
    <PageTitleSlotContext.Provider value={slot}>
      <div ref={slot.set} />
      <ApiProvider orgSlug={context.orgSlug} service={browser}>
        <PageHydration state={state} renderedAt={Date.now()}>
          <Screens>
            <ListPage orgSlug={context.orgSlug} />
          </Screens>
        </PageHydration>
      </ApiProvider>
    </PageTitleSlotContext.Provider>
  );
  const container = document.createElement("div");
  container.innerHTML = renderToString(tree);
  const selector = 'table[aria-label="Records"]';
  expect(container.querySelectorAll("table")).toHaveLength(1);
  const table = container.querySelector(selector);
  if (!table) throw new Error("Expected the Records table in server HTML");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(snapshot.records.length);
  for (const { id } of snapshot.records) {
    expect(
      table.querySelector(`tbody a[href="${moduleRecordPath(context.orgSlug, name, id)}"]`),
    ).not.toBeNull();
  }
  const added: Element[] = [];
  const observer = new MutationObserver((mutations) => {
    for (const { addedNodes } of mutations)
      for (const node of addedNodes)
        if (node instanceof Element) {
          if (node.matches(selector)) added.push(node);
          added.push(...node.querySelectorAll(selector));
        }
  });
  observer.observe(container, { childList: true, subtree: true });
  const onRecoverableError = vi.fn();
  const root = await act(async () => hydrateRoot(container, tree, { onRecoverableError }));
  try {
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelector(selector)).toBe(table);
    expect(added).toEqual([]);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  } finally {
    observer.disconnect();
    act(() => root.unmount());
  }
});

it("leaves a browser-session filter to the client list read", async () => {
  const key = writeListFilter(context.orgSlug, name, "all-leads", {
    ...NO_LIST_FILTER,
    letter: "M",
  });
  const { page, records } = fixture({ filter: key ?? "" }, { viewId: "all-leads" });
  const serverList = vi.spyOn(records, "list");
  expect(await prefetchModuleList(page)).toBeUndefined();
  expect(serverList).not.toHaveBeenCalled();

  const browser = createPageRecordService(context);
  const browserList = vi.spyOn(browser, "list");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  render(
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      <ModuleListClient
        orgSlug={context.orgSlug}
        definition={leadsScreenDefinition}
        viewId="all-leads"
      />
    </ApiProvider>,
  );
  await waitFor(() => expect(browserList).toHaveBeenCalledTimes(1));
  expect(browserList).toHaveBeenCalledWith(
    name,
    expect.objectContaining({
      filters: { field: "Full_Name", comparator: "starts_with", value: "M" },
    }),
  );
});

it("prefetches the user's default view with its saved page size and sort", async () => {
  const { page, records } = fixture();
  const viewId = "mailing-labels";
  sources.viewStates.mockResolvedValue([
    {
      viewId,
      favorite: false,
      isDefault: true,
      lastUsedAt: null,
      filters: [],
      tab: null,
      tabAt: null,
      sort: { field: "Company", order: "desc" },
      asDropdown: false,
      settings: { perPage: 20 },
      lockedReady: [],
    },
  ]);
  const list = vi.spyOn(records, "list");
  const state = await prefetchModuleList(page);
  expect(state?.queries.length).toBeGreaterThan(0);
  expect(list).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledWith(
    name,
    expect.objectContaining({
      viewId,
      page: 1,
      perPage: 20,
      sort: { field: "Company", order: "desc" },
    }),
  );
});

it.each(["board", "timeline", "chart", "sheet", "split"])(
  "leaves the %s presentation to the browser",
  async (presentation) => {
    const { page, records } = fixture({ presentation });
    const list = vi.spyOn(records, "list");
    expect(await prefetchModuleList(page)).toBeUndefined();
    expect(list).not.toHaveBeenCalled();
  },
);

it("leaves a chosen Canvas design and an unknown browser preference to the browser", async () => {
  const { page, records } = fixture();
  const list = vi.spyOn(records, "list");
  sources.canvas = JSON.stringify([context.userId, name]);
  expect(await prefetchModuleList(page)).toBeUndefined();
  sources.canvas = undefined;
  expect(await prefetchModuleList(page)).toBeUndefined();
  expect(list).not.toHaveBeenCalled();
});

it("leaves the default Deals board to the browser", async () => {
  const { page, records } = fixture();
  const deals = moduleEntry("Deals");
  if (!deals) throw new Error("Missing Deals module");
  const list = vi.spyOn(records, "list");
  expect(await prefetchModuleList({ ...page, module: deals })).toBeUndefined();
  expect(list).not.toHaveBeenCalled();
});

function RecordProbe({ id }: { id: string }) {
  const options = useFormat();
  const record = useRecord(name, id);
  const metadata = useModule(name);
  if (record.isError) return <p>{record.error.name}</p>;
  if (!record.data || !metadata.data) return null;
  return (
    <p>
      {String(record.data.fields.Last_Name)}{" "}
      {formatDateTime(String(record.data.fields.Modified_Time), options)}
    </p>
  );
}

async function recordFixture() {
  const { page, records } = fixture();
  const record = await records.create(name, { Last_Name: "Hydration", Company: "Sample" });
  return { page: { ...page, route: { ...page.route, recordId: record.id } }, records, record };
}

it.each([-15_000, 15_000])(
  "hydrates a localized record with browser clock offset %i",
  async (offset) => {
    const { page, records, record } = await recordFixture();
    const serverGet = vi.spyOn(records, "get");
    const serverList = vi.spyOn(records, "list");
    const state = await prefetchModuleRecord(page);
    expect(serverGet).toHaveBeenCalledTimes(1);
    expect(serverList).not.toHaveBeenCalled();
    if (!state) throw new Error("Expected a prefetched record");
    const dehydratedRecord = state.queries.find(({ queryKey }) => queryKey.at(-1) === record.id)
      ?.state.data as RecordData;
    expect(Object.getPrototypeOf(dehydratedRecord.fields)).toBe(Object.prototype);
    const browser = createPageRecordService(context);
    const browserGet = vi.spyOn(browser, "get");
    const browserModule = vi.spyOn(browser, "getModule");
    const tree = (
      <LanguageProvider language="tr">
        <ApiProvider orgSlug={context.orgSlug} service={browser}>
          <FormatProvider format={format}>
            <PageHydration state={state} renderedAt={Date.now()}>
              <RecordProbe id={record.id} />
            </PageHydration>
          </FormatProvider>
        </ApiProvider>
      </LanguageProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    const expected = `Hydration ${formatDateTime(String(record.fields.Modified_Time), format)}`;
    expect(container.textContent).toBe(expected);
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + offset);
    const onRecoverableError = vi.fn();
    const root = hydrateRoot(container, tree, { onRecoverableError });
    try {
      await act(async () => {});
      expect(container.textContent).toBe(expected);
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(browserGet).not.toHaveBeenCalled();
      expect(browserModule).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  },
);

it("shares a hydrated record with a late subscriber and refetches on invalidation and remount", async () => {
  const { page, record } = await recordFixture();
  const state = await prefetchModuleRecord(page);
  if (!state) throw new Error("Expected a prefetched record");
  const browser = createPageRecordService(context);
  const get = vi.spyOn(browser, "get");
  let client: ReturnType<typeof useQueryClient> | undefined;
  function Probe() {
    client = useQueryClient();
    return <RecordProbe id={record.id} />;
  }
  const renderedAt = Date.now();
  const tree = (shown: boolean, detail = false) => (
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      <PageHydration state={state} renderedAt={renderedAt}>
        {shown ? <Probe /> : null}
        {detail ? <RecordProbe id={record.id} /> : null}
      </PageHydration>
    </ApiProvider>
  );
  const view = render(tree(true));
  await act(async () => {});
  expect(get).not.toHaveBeenCalled();
  view.rerender(tree(true, true));
  expect(screen.getAllByText(/^Hydration /)).toHaveLength(2);
  await act(async () => {});
  expect(get).not.toHaveBeenCalled();
  await act(async () => {
    await client?.invalidateQueries({ queryKey: apiKeys.record(context.orgSlug, name, record.id) });
  });
  expect(get).toHaveBeenCalledTimes(1);
  view.rerender(tree(false));
  await act(async () => {});
  view.rerender(tree(true));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

it("saves a new field using the hydrated revision in an adapter holding the previous revision", async () => {
  const { page, records, record } = await recordFixture();
  const previous = await records.getModuleProjection(name);
  const textField = previous.fields.find(({ apiName }) => apiName === "Last_Name");
  if (!textField) throw new Error("Missing Leads text field");
  const field = {
    ...textField,
    apiName: "New_Text",
    id: "field:new",
    required: false,
    custom: true,
  };
  const fetch = vi.fn(async (path: string, options?: ApiFetchOptions) => {
    if (options?.method === "PUT") return { data: [{ details: { id: record.id } }] };
    if (path.endsWith(`/${record.id}`)) return { data: [{ id: record.id, New_Text: "Fresh" }] };
    if (path.includes("/fields?"))
      return { revision: previous.revision, fields: previous.fields.map(encodeField) };
    if (path.includes("/layouts?"))
      return { revision: previous.revision, layouts: [encodeLayout(previous)] };
    return { revision: previous.revision, modules: [encodeModule(previous)] };
  });
  const browser = createHttpRecordService({ orgSlug: context.orgSlug, fetch });
  expect(
    (await browser.getModule(name)).fields.some(({ apiName }) => apiName === field.apiName),
  ).toBe(false);
  vi.spyOn(records, "getModuleProjection").mockResolvedValue({
    ...previous,
    revision: "new:2",
    fields: [...previous.fields, field],
  });
  const state = await prefetchModuleRecord(page);
  if (!state) throw new Error("Expected a prefetched record");
  fetch.mockClear();
  function FieldProbe() {
    const metadata = useModule(name);
    return <p>{metadata.data?.fields.find(({ apiName }) => apiName === field.apiName)?.apiName}</p>;
  }
  render(
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      <PageHydration state={state} renderedAt={Date.now()}>
        <RecordProbe id={record.id} />
        <FieldProbe />
      </PageHydration>
    </ApiProvider>,
  );
  expect(screen.getByText(field.apiName)).toBeTruthy();
  expect(await browser.update(name, record.id, { New_Text: "Fresh" })).toMatchObject({
    fields: { New_Text: "Fresh" },
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({
    method: "PUT",
    body: { data: [{ New_Text: "Fresh" }] },
  });
});

it("checks the API profile gate before reading a record or list for a refused user", async () => {
  const { page, records } = await recordFixture();
  const permissions = standardPermissions();
  sources.snapshot.mockResolvedValue({
    profileKind: "standard",
    permissions: {
      ...permissions,
      modules: { ...permissions.modules, Leads: { ...permissions.modules.Leads, view: false } },
    },
  } satisfies Partial<AccessSnapshot>);
  const get = vi.spyOn(records, "get");
  const list = vi.spyOn(records, "list");
  await expect(prefetchModuleRecord(page)).rejects.toMatchObject({ code: "permission_denied" });
  await expect(prefetchModuleList(page)).rejects.toMatchObject({ code: "permission_denied" });
  expect(get).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

it("lets a browser record read succeed after the server read fails", async () => {
  const { page, records, record } = await recordFixture();
  vi.spyOn(records, "get").mockRejectedValueOnce(new Error("Read failed"));
  await expect(prefetchModuleRecord(page)).rejects.toThrow("Read failed");
  const browser = createPageRecordService(context);
  const browserGet = vi.spyOn(browser, "get");
  render(
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      <RecordProbe id={record.id} />
    </ApiProvider>,
  );
  expect(await screen.findByText(/^Hydration /)).toBeTruthy();
  expect(browserGet).toHaveBeenCalledTimes(1);
});

it("keeps a failed server list out of hydration and lets the client load it", async () => {
  const { page, records } = fixture();
  const list = vi.spyOn(records, "list").mockRejectedValueOnce(new Error("Read failed"));
  expect(await prefetchModuleList(page)).toBeUndefined();
  expect(list).toHaveBeenCalledTimes(1);
  const browser = createPageRecordService(context);
  const browserList = vi.spyOn(browser, "list");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  render(
    <ApiProvider orgSlug={context.orgSlug} service={browser}>
      <ModuleListClient orgSlug={context.orgSlug} definition={leadsScreenDefinition} />
    </ApiProvider>,
  );
  expect(await screen.findByRole("table", { name: "Records" })).toBeTruthy();
  expect(browserList).toHaveBeenCalledTimes(1);
});

it("reads the company and the contact of a document with it, as far as the reader may", async () => {
  const { page, records } = fixture();
  const quotes = moduleEntry("Quotes");
  if (!quotes) throw new Error("Missing Quotes module");
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const contact = await records.create("Contacts", { Last_Name: "Person" });
  const product = await records.create("Products", { Product_Name: "Part" });
  const quote = await records.create("Quotes", {
    Subject: "Offer",
    Account_Name: { module: "Accounts", id: account.id },
    Contact_Name: { module: "Contacts", id: contact.id },
    Quoted_Items: [
      {
        ...{ Product_Name: { module: "Products", id: product.id } },
        ...{ Quantity: 1, List_Price: 1 },
      },
    ],
  });
  const read = async () => {
    const state = await prefetchModuleRecord({
      ...page,
      module: quotes,
      route: { ...page.route, moduleTab: "Quotes", recordId: quote.id },
    });
    return state?.queries.map(({ queryKey }) => queryKey.at(-1));
  };
  expect(await read()).toEqual(expect.arrayContaining([quote.id, account.id, contact.id]));

  const permissions = standardPermissions();
  sources.snapshot.mockResolvedValue({
    profileKind: "standard",
    permissions: {
      ...permissions,
      modules: {
        ...permissions.modules,
        Contacts: { ...permissions.modules.Contacts, view: false },
      },
    },
  } satisfies Partial<AccessSnapshot>);
  const get = vi.spyOn(records, "get");
  const known = await read();
  expect(known).toContain(account.id);
  expect(known).not.toContain(contact.id);
  expect(get.mock.calls.map(([module]) => module)).not.toContain("Contacts");
});
