import { ForbiddenError, NotFoundError, RecordDeletedError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { moduleIndexPage, modulePageMetadata, renderModuleRoute } from "./module-route";
import { resolveModuleScreen } from "./registry";
import { moduleClonePage, moduleCreatePage, moduleEditPage } from "./routes/form";
import { moduleBeginPage, moduleListPage } from "./routes/list";
import { moduleDraftsPage, moduleTagsPage } from "./routes/more";
import { moduleDetailPage } from "./routes/record";
import type { ModuleScreenDefinition } from "./types";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (href: string) => {
    throw new Error(`REDIRECT ${href}`);
  },
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/crm/sample-org/tab/SampleTab/gone",
}));
const records = vi.hoisted(() => ({
  get: vi.fn(),
  getPageRecords: vi.fn(),
  getModule: vi.fn(),
  getModuleProjection: vi.fn(),
  getView: vi.fn(),
  listViews: vi.fn(),
  count: vi.fn(),
}));
vi.mock("@crm/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWorkCalendar: async () => ({ hours: null, holidays: [] }),
}));
vi.mock("@crm/core/access", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccessSnapshot: async () => ({ profileKind: "administrator" }),
}));
vi.mock("@crm/core/records/view-states", () => ({
  viewUserStates: { list: async () => [] },
}));
vi.mock("@/lib/customization", () => ({
  getCustomizationService: () => ({ prepare: async () => ({ capabilities: () => ({}) }) }),
}));
vi.mock("@/lib/records", () => ({
  getRecordService: () => records,
  getPageRecords: records.getPageRecords,
}));
vi.mock("@/server/translations/shown-names", () => ({ shownTranslations: async () => null }));
vi.mock("@/lib/session", () => ({
  requireOrgContext: async () => ({ userId: "route-author" }),
  getSession: async () => null,
}));
const moduleNames = vi.hoisted(() => ({ value: [] as [string, object][] }));
vi.mock("@crm/core/records/fixture/metadata-projection", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fixtureCustomizationPort: () => ({ open: async () => {}, moduleNames: () => moduleNames.value }),
}));
const browser = vi.hoisted(() => ({
  language: "en",
  fetchSite: "same-origin" as string | null,
  flight: false,
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      "accept-language": browser.language,
      ...(browser.fetchSite ? { "sec-fetch-site": browser.fetchSite } : {}),
      ...(browser.flight ? { rsc: "1" } : {}),
    }),
  cookies: async () => new Map(),
}));
vi.mock("@/components/shell/page-title", () => ({
  PageTitle: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
// A module that only this test has: its names on the server, its screens in the browser.
vi.mock("./directory", async (importOriginal) => {
  const original = await importOriginal<typeof import("./directory")>();
  const sample = {
    ...original.moduleEntryByTab("Leads"),
    apiName: "Specimens",
    tab: "SampleTab",
    pageTitle: "Samples",
    singularLabel: "Sample",
    pluralLabel: "Samples",
  };
  return {
    ...original,
    moduleEntryByTab: (tab: string) =>
      tab === "SampleTab" ? sample : original.moduleEntryByTab(tab),
  };
});
vi.mock("./module-pages", async () => {
  const { definitionProvider } = await import("./page-definition");
  const { leadsScreenDefinition: base } = await import("./leads/definition");
  const Screens = definitionProvider({
    ...base,
    apiName: "Specimens",
    tab: "SampleTab",
    pageTitle: "Samples",
    singularLabel: "Sample",
    pluralLabel: "Samples",
    list: { ...base.list, module: "Specimens", singularLabel: "Sample", pluralLabel: "Samples" },
    detail: { ...base.detail, statusRibbon: undefined },
  });
  return {
    ScreensOf: ({ children }: { children: ReactNode }) => <Screens>{children}</Screens>,
  };
});
vi.mock("./module-list-client", () => ({
  ModuleListClient: ({
    definition,
    viewId,
  }: {
    definition: ModuleScreenDefinition;
    viewId?: string;
  }) => (
    <p>
      {definition.apiName}:list:{viewId ?? "default"}
    </p>
  ),
}));
vi.mock("@/components/records/detail/record-detail-screen", () => ({
  RecordDetailScreen: ({
    definition,
    recordId,
  }: {
    definition: ModuleScreenDefinition;
    recordId: string;
  }) => (
    <p>
      {definition.apiName}:detail:{recordId}:
      {definition.detail.statusRibbon ? "ribbon" : "no ribbon"}
    </p>
  ),
}));
vi.mock("./module-form-client", () => ({
  ModuleFormClient: ({
    definition,
    recordId,
    cloneSourceId,
  }: {
    definition: ModuleScreenDefinition;
    recordId?: string;
    cloneSourceId?: string;
  }) => (
    <p>
      {definition.apiName}:form:{recordId ?? cloneSourceId ?? "new"}
    </p>
  ),
}));

beforeEach(async () => {
  vi.resetAllMocks();
  browser.fetchSite = "same-origin";
  browser.flight = false;
  records.getPageRecords.mockReturnValue(records);
  const baseline = createFixtureRecordService({
    orgId: "module-route",
    orgSlug: "sample-org",
    orgName: "Samples",
    userId: "route-author",
    role: "admin",
  });
  const projection = await baseline.getModuleProjection("Leads");
  records.getModule.mockResolvedValue(projection);
  records.getModuleProjection.mockResolvedValue({
    ...projection,
    views: projection.views.map((view) => ({ ...view, id: "custom-sample" })),
  });
  records.listViews.mockResolvedValue([
    { id: "other-samples", isDefault: false },
    { id: "all-samples", isDefault: true },
  ]);
  records.count.mockResolvedValue(3);
});
afterEach(cleanup);

const params = (extra = {}) =>
  Promise.resolve({ orgSlug: "sample-org", moduleTab: "SampleTab", ...extra });

test.each([
  [moduleListPage, {}, "Specimens:list:default"],
  [moduleListPage, { viewId: "custom-sample" }, "Specimens:list:custom-sample"],
  [moduleDetailPage, { recordId: "sample-record" }, "Specimens:detail:sample-record:no ribbon"],
  [moduleCreatePage, {}, "Specimens:form:new"],
  [moduleEditPage, { recordId: "sample-record" }, "Specimens:form:sample-record"],
  [moduleClonePage, { recordId: "sample-record" }, "Specimens:form:sample-record"],
])("resolves a test-only second module for route %#", async (page, extra, expected) => {
  render(await page({ params: params(extra) }));
  expect(screen.getByRole("heading", { name: "Samples" })).toBeTruthy();
  expect(await screen.findByText(expected)).toBeTruthy();
});

test("renders moduleTagsPage with Manage Tags and module badge", async () => {
  render(await moduleTagsPage({ params: params() }));
  expect(await screen.findByRole("heading", { name: "Manage Tags" })).toBeTruthy();
  expect(screen.getAllByText("Samples")).toHaveLength(2);
});

test("renders moduleDraftsPage with Drafts heading", async () => {
  render(await moduleDraftsPage({ params: params() }));
  expect(await screen.findByRole("heading", { name: "Drafts" })).toBeTruthy();
});

test("uses the registered title even when tab and API names differ", async () => {
  expect(await modulePageMetadata({ params: params() })).toEqual({ title: "Samples" });
  expect(resolveModuleScreen("Specimens")).toBeUndefined();
});

test("titles a module page in the interface language", async () => {
  const leads = { params: Promise.resolve({ orgSlug: "sample-org", moduleTab: "Leads" }) };
  expect(await modulePageMetadata(leads)).toEqual({ title: "Leads" });
  vi.stubEnv("CRM_DEFAULT_LANGUAGE", "tr");
  try {
    expect(
      await modulePageMetadata({
        params: Promise.resolve({ orgSlug: "sample-org", moduleTab: "Leads" }),
      }),
    ).toEqual({ title: "Müşteri Adayları" });
  } finally {
    vi.unstubAllEnvs();
  }
});

test.each([
  moduleListPage,
  moduleDetailPage,
  moduleCreatePage,
  moduleEditPage,
  moduleClonePage,
  moduleTagsPage,
  moduleDraftsPage,
  modulePageMetadata,
])("unknown tabs use the existing not-found boundary %#", async (page) => {
  await expect(
    page({
      params: Promise.resolve({
        orgSlug: "sample-org",
        moduleTab: "Unknown",
        recordId: "sample-record",
      }),
    }),
  ).rejects.toThrow("NEXT_NOT_FOUND");
});

const DEFAULT_LIST = "REDIRECT /crm/sample-org/tab/SampleTab/custom-view/all-samples/list";

test("a bare module address opens the default view", async () => {
  await expect(moduleIndexPage({ params: params() })).rejects.toThrow(DEFAULT_LIST);
  expect(records.count).toHaveBeenCalledWith("Specimens", { viewId: "all-samples" });
});

test("a bare module address carries list parameters through its default-view redirect", async () => {
  await expect(
    moduleIndexPage({
      params: params(),
      searchParams: Promise.resolve({ page: "2", sort_by: "Company", filter: "sample-key" }),
    }),
  ).rejects.toThrow(`${DEFAULT_LIST}?page=2&sort_by=Company&filter=sample-key`);
});

test("a module without records opens its begin page, which leaves once records exist", async () => {
  records.count.mockResolvedValue(0);
  await expect(moduleIndexPage({ params: params() })).rejects.toThrow(
    "REDIRECT /crm/sample-org/tab/SampleTab/begin",
  );
  render(await moduleBeginPage({ params: params() }));
  expect(await screen.findByText("Specimens:list:default")).toBeTruthy();
  records.count.mockResolvedValue(1);
  await expect(moduleBeginPage({ params: params() })).rejects.toThrow(DEFAULT_LIST);
});

test("missing records and views answer not found before anything renders", async () => {
  records.get.mockRejectedValue(new NotFoundError());
  records.getView.mockRejectedValue(new NotFoundError());
  for (const page of [moduleDetailPage, moduleEditPage, moduleClonePage])
    await expect(page({ params: params({ recordId: "gone" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  await expect(moduleListPage({ params: params({ viewId: "gone" }) })).rejects.toThrow(
    "NEXT_NOT_FOUND",
  );
});

test("a deleted record says so on every page of its address", async () => {
  records.get.mockRejectedValue(new RecordDeletedError(true));
  for (const page of [moduleDetailPage, moduleEditPage, moduleClonePage]) {
    render(await page({ params: params({ recordId: "gone" }) }));
    expect(screen.getByText("This action cannot be performed.")).toBeTruthy();
    cleanup();
  }
});

test("a forbidden module is left to the client access message", async () => {
  for (const read of [records.get, records.listViews]) read.mockRejectedValue(new ForbiddenError());
  render(await moduleDetailPage({ params: params({ recordId: "hidden" }) }));
  expect(await screen.findByText("Specimens:detail:hidden:no ribbon")).toBeTruthy();
  await expect(moduleIndexPage({ params: params() })).rejects.toThrow(
    "REDIRECT /crm/sample-org/tab/SampleTab/list",
  );
});

test("a failed server record read still renders the client route", async () => {
  records.get.mockRejectedValueOnce(new Error("Read failed"));
  render(await moduleDetailPage({ params: params({ recordId: "sample-record" }) }));
  expect(await screen.findByText("Specimens:detail:sample-record:no ribbon")).toBeTruthy();
});

test("a navigation can show the shell while the list data is still being read", async () => {
  browser.flight = true;
  let finish: () => void = () => {};
  const pending = new Promise<undefined>((resolve) => {
    finish = () => resolve(undefined);
  });
  const tree = await renderModuleRoute(
    { params: params() },
    "list",
    () => <p>Client list</p>,
    () => pending,
  );
  const { container } = await act(async () => render(tree));
  expect(screen.getByRole("heading", { name: "Samples" })).toBeTruthy();
  expect(container.querySelector(".module-list-page[aria-hidden=true]")).not.toBeNull();
  expect(screen.queryByText("Client list")).toBeNull();
  await act(async () => finish());
  expect(await screen.findByText("Client list")).toBeTruthy();
});

test.each([null, "none", "same-site"])(
  "does not send a Lead's outbound-restricted email in HTML for fetch site %s",
  async (fetchSite) => {
    browser.fetchSite = fetchSite;
    const email = "restricted@example.test";
    records.get.mockResolvedValue({ id: "lead-1", fields: { Email: email } });
    const tree = await moduleDetailPage({
      params: params({ moduleTab: "Leads", recordId: "lead-1" }),
    });
    expect(records.get).toHaveBeenCalledWith("Leads", "lead-1");
    expect(records.getPageRecords).not.toHaveBeenCalled();
    expect(JSON.stringify(tree)).not.toContain(email);
  },
);

test("a renamed module names its browser tab", async () => {
  moduleNames.value = [["Leads", { singularLabel: "Enquiry", pluralLabel: "Enquiries" }]];
  const title = async (moduleTab: string) =>
    (await modulePageMetadata({ params: Promise.resolve({ orgSlug: "acme", moduleTab }) })).title;
  try {
    expect(await title("Leads")).toBe("Enquiries");
    expect(await title("Contacts")).toBe("Contacts");
  } finally {
    moduleNames.value = [];
  }
});
