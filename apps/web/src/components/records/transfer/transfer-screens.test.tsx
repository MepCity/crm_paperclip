import type { ExportJob, ImportJob, TransferModule } from "@crm/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { PageTitleContext } from "@/components/shell/page-title";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import {
  ExportHistoryScreen,
  ImportHistoryScreen,
  ImportPageTitle,
  ImportWizardScreen,
} from "./transfer-screens";

const state = vi.hoisted(() => ({
  data: undefined as ImportJob[] | ExportJob[] | undefined,
  isLoading: false,
  isError: true,
  push: vi.fn(),
  language: "en" as "en" | "tr",
}));
vi.mock("@/i18n/client-provider", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/i18n/client-provider")>();
  const { translator } = await import("@/i18n/catalogs");
  return {
    ...original,
    useUiLanguage: () => state.language,
    useUiTranslations: () => translator(state.language),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/lib/api/client/provider", () => ({ useOrgSlug: () => "test-org" }));
vi.mock("./export-launcher", () => ({
  ExportLauncher: (props: { onOpenChange: unknown }) => {
    const { onOpenChange: _change, ...shown } = props;
    return <output data-testid="launcher">{JSON.stringify(shown)}</output>;
  },
}));
vi.mock("@/lib/api/client/hooks", () => ({
  useTransferClient: () => ({
    exportDownloadUrl: (id: string) => `/exports/${id}`,
    sampleCsvUrl: () => "/sample",
    sampleXlsxUrl: () => "/sample-xlsx",
  }),
  useImportHistory: () => state,
  useExportHistory: () => state,
}));
afterEach(() => {
  cleanup();
  state.push.mockClear();
  state.data = undefined;
  state.isError = true;
  state.language = "en";
});

test.each([
  { Screen: ImportHistoryScreen, label: "Import", empty: "No imports in the last 7 days." },
  { Screen: ExportHistoryScreen, label: "Export", empty: "No exports in the last 7 days." },
])(
  "$label history does not present a failed request as empty history",
  ({ Screen, label, empty }) => {
    render(<Screen />);
    expect(screen.getByRole("alert").textContent).toBe(
      `${label} history could not be loaded. Try again.`,
    );
    expect(screen.queryByText(empty)).toBeNull();
  },
);

const activityModules: { module: TransferModule; label: string }[] = [
  { module: "Tasks", label: "Tasks" },
  { module: "Calls", label: "Calls" },
  { module: "Events", label: "Meetings" },
];

test.each(activityModules)("import history labels $module as $label", ({ module, label }) => {
  state.isError = false;
  state.data = [
    {
      id: "import-1",
      module,
      fileName: "activities.csv",
      createdBy: { id: "user-1", name: "Test User" },
      createdAt: "2026-10-14T10:00:00Z",
      status: "completed",
      counts: { created: 1, updated: 0, skipped: 0, errors: 0 },
      undoable: false,
      rows: [],
    },
  ];
  render(<ImportHistoryScreen />);
  expect(screen.getByRole("cell", { name: label })).toBeTruthy();
});

test.each(activityModules)("export history labels $module as $label", ({ module, label }) => {
  state.isError = false;
  state.data = [
    {
      id: "export-1",
      module,
      fileName: "activities.csv",
      scope: { kind: "selected", count: 1 },
      request: { ids: ["1"], fields: "all" },
      file: "stored",
      createdBy: { id: "user-1", name: "Test User" },
      createdAt: "2026-10-14T10:00:00Z",
      status: "completed",
      rowCount: 1,
    },
  ];
  render(<ExportHistoryScreen />);
  expect(screen.getByRole("cell", { name: label })).toBeTruthy();
});

test.each(activityModules)(
  "cancel $module import returns to the $label screen",
  async ({ module, label }) => {
    render(<ImportWizardScreen module={module} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(state.push).toHaveBeenCalledWith(`/crm/test-org/tab/${label}/list`);
  },
);

const failed = (over: Partial<ExportJob>): ExportJob => ({
  id: "export-1",
  module: "Events",
  fileName: "meetings.csv",
  scope: {
    kind: "view",
    id: "all-meetings",
    name: "All Meetings",
    systemDefined: true,
    plural: "Meetings",
  },
  request: { viewId: "all-meetings", fields: { include: ["Event_Title"] } },
  createdBy: { id: "user-1", name: "Test User" },
  createdAt: "2026-10-14T10:00:00Z",
  status: "failed",
  rowCount: 0,
  file: "none",
  ...over,
});
const launched = () => JSON.parse(screen.getByTestId("launcher").textContent ?? "");

test("retry opens the export dialog with the module, scope and fields of that export", async () => {
  state.isError = false;
  state.data = [failed({})];
  render(<ExportHistoryScreen />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
  expect(launched()).toEqual({
    module: "Events",
    moduleLabel: "Meetings",
    viewId: "all-meetings",
    initialFields: { include: ["Event_Title"] },
    open: true,
  });
  expect(state.push).not.toHaveBeenCalled();
});

test("retry of a selection exports the same records", async () => {
  state.isError = false;
  state.data = [
    failed({ scope: { kind: "selected", count: 2 }, request: { ids: ["1", "2"], fields: "all" } }),
  ];
  render(<ExportHistoryScreen />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
  expect(launched()).toMatchObject({ selectedIds: ["1", "2"], initialFields: "all" });
});

test.each([
  ["tr", "Seçili kayıtlar (2)", "Tüm Toplantılar"],
  ["en", "Selected records (2)", "All Meetings"],
] as const)("the scope follows the %s interface language", (language, selection, view) => {
  state.language = language;
  state.isError = false;
  state.data = [failed({ scope: { kind: "selected", count: 2 } }), failed({ id: "export-2" })];
  render(<ExportHistoryScreen />);
  expect(screen.getByRole("cell", { name: selection })).toBeTruthy();
  expect(screen.getByRole("cell", { name: view })).toBeTruthy();
});

test.each([
  ["tr", "Dışa Veri Aktar", "Bir Dışa Aktarım başlat", "ihtiyacınız var", "İleri"],
  ["en", "Export Data", "Start an Export", "data backup", "Next"],
] as const)(
  "an export starts from the page in %s",
  async (language, heading, start, backup, next) => {
    const user = userEvent.setup();
    state.language = language;
    state.isError = false;
    state.data = [];
    render(<ExportHistoryScreen />);
    expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    expect(screen.getByRole("link", { name: backup }).getAttribute("href")).toBe(
      "/crm/test-org/settings/data-backup",
    );
    await user.click(screen.getByRole("button", { name: start }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: next }));
    expect(launched()).toMatchObject({ module: "Leads", open: true });
  },
);

test("a viewer sees only the modules and links they may use", async () => {
  state.isError = false;
  state.data = [];
  const none = {
    modules: new Proxy({}, { get: () => ({ export: false }) }),
    profile: {},
    admin: {},
  };
  render(
    <PermissionsProvider permissions={none as unknown as ClientPermissions}>
      <ExportHistoryScreen />
    </PermissionsProvider>,
  );
  expect(screen.queryByRole("button", { name: "Start an Export" })).toBeNull();
  expect(screen.queryByRole("link", { name: "data backup" })).toBeNull();
  expect(screen.getByText(/you need a data backup/)).toBeTruthy();
});

test.each([
  ["tr", "Firmalar İçe Aktar"],
  ["en", "Import Accounts"],
] as const)("import tab title follows %s interface language", (language, expected) => {
  state.language = language;
  const setTitle = vi.fn();
  render(
    <PageTitleContext.Provider value={setTitle}>
      <ImportPageTitle module="Accounts" />
    </PageTitleContext.Provider>,
  );
  expect(document.title).toBe(`${expected} | MepCity CRM`);
});
