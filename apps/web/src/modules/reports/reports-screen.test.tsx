import type { ReportRelation } from "@crm/core/definitions";
import { relationKey } from "@crm/core/definitions/report-relations";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization, zonedDay } from "@crm/core/format";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { reportBuilderActions, reportItemActions } from "@/lib/definitions/bound-actions";
import {
  listReportItems,
  reportAccess,
  runStoredReport,
  storedInput,
} from "@/lib/definitions/reports";
import { FormatProvider } from "@/lib/format-context";
import { resetPreferenceStoreForTests } from "@/lib/preferences";
import { deliveredReport, isCloneable, READY_MADE_REPORTS } from "./ready-made";
import { ReportEditScreen } from "./report-edit-screen";
import { ReportResultScreen } from "./report-result-screen";
import { ReportsScreen } from "./reports-screen";
import { createReportBackend, type ReportBackend } from "./test-backend";

// Only storage and sign-in are replaced; see `test-backend.ts`.
const holder = vi.hoisted(() => ({ backend: null as unknown }));
const backend = () => holder.backend as ReportBackend;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/shell/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/lib/session", () => ({
  requireOrgContext: async () => backend().context(),
  getSession: async () => null,
}));
vi.mock("@/lib/records", () => ({ getRecordService: () => backend().records() }));
vi.mock("@/lib/definitions/ports", () => ({
  definitionPorts: async () => backend().ports,
  definitionMetadata: () => backend().customization,
}));
vi.mock("@crm/core", async (original) => ({
  ...(await original<object>()),
  listMembers: async () => backend().members,
  userNameMap: async () => new Map(backend().members.map((user) => [user.userId, user.name])),
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<object>()),
  getAccessSnapshot: async () => backend().snapshot(),
}));

const assign = vi.fn();
let files: { name: string; blob: Blob }[] = [];
beforeEach(() => {
  holder.backend = createReportBackend();
  assign.mockReset();
  files = [];
  vi.stubGlobal("location", { ...window.location, assign });
  let blob: Blob | undefined;
  URL.createObjectURL = (value) => {
    blob = value as Blob;
    return "blob:test";
  };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    if (blob) files.push({ name: this.download, blob });
  });
});
afterEach(() => {
  cleanup();
  resetPreferenceStoreForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const itemActions = reportItemActions("org");
const builderActions = reportBuilderActions("org");
async function openList(language: "en" | "tr" = "en") {
  cleanup();
  const ctx = backend().context();
  const [reports, access] = await Promise.all([listReportItems(ctx), reportAccess(ctx)]);
  render(
    <LanguageProvider language={language}>
      <ReportsScreen
        orgSlug="org"
        userId={ctx.userId}
        canManage={access.canManage}
        canExport={access.canExport}
        initialReports={reports}
        actions={itemActions}
        builderActions={builderActions}
      />
    </LanguageProvider>,
  );
  return userEvent.setup();
}
async function openReport(id: string, language: "en" | "tr" = "en") {
  cleanup();
  const ctx = backend().context();
  const result = await runStoredReport(ctx, id);
  const item = (await listReportItems(ctx)).find((row) => row.id === id);
  if (!result || !item) throw new Error("Report missing");
  render(
    <LanguageProvider language={language}>
      <ReportResultScreen
        orgSlug="org"
        initialResult={result}
        item={item}
        canExport={(await reportAccess(ctx)).canExport}
        actions={itemActions}
      />
    </LanguageProvider>,
  );
  return userEvent.setup();
}
const listed = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1]?.textContent ?? "");
async function choose(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
  await user.click(screen.getByRole("button", { name: from }));
  await user.click(await screen.findByRole("option", { name: to }));
}
async function rowAction(user: ReturnType<typeof userEvent.setup>, name: string, action: string) {
  await user.click(screen.getByRole("button", { name: `Report actions: ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}
type User = ReturnType<typeof userEvent.setup>;
/** Opens a panel of the editor, ticks what is named, and takes it over. */
async function tick(user: User, section: string, ...names: string[]) {
  await user.click(await screen.findByRole("button", { name: `Edit ${section}` }));
  const panel = screen.getByRole("region", { name: section });
  for (const name of names) await user.click(within(panel).getByRole("checkbox", { name }));
  return panel;
}
const done = (user: User) => user.click(screen.getByRole("button", { name: "Done" }));
/** "Save" of the page, then of the window that asks for the name. */
async function saveAs(user: User, name?: string, language: "en" | "tr" = "en") {
  const save = language === "en" ? "Save" : "Kaydet";
  await waitFor(() =>
    expect(screen.getByRole("button", { name: save })).toHaveProperty("disabled", false),
  );
  await user.click(screen.getByRole("button", { name: save }));
  const dialog = await screen.findByRole("dialog");
  if (name !== undefined) {
    const field = within(dialog).getByRole("textbox", {
      name: language === "en" ? /Report Name/ : /Rapor Adı/,
    });
    await user.clear(field);
    await user.type(field, name);
  }
  return {
    dialog,
    confirm: () => user.click(within(dialog).getByRole("button", { name: save })),
  };
}
async function openFilter(user: User) {
  await user.click(await screen.findByRole("tab", { name: "Filters" }));
  await user.click(screen.getByRole("button", { name: "Edit Filters" }));
  return screen.findByRole("dialog", { name: "Add Filter" });
}
async function saveReport(input: Record<string, unknown> = {}) {
  const result = await builderActions.save(
    {
      name: "Pipeline",
      description: "",
      module: "Deals",
      columns: ["Deal_Name", "Amount"],
      criteria: { field: "Deal_Name", comparator: "starts_with", value: "RT " },
      grouping: [{ field: "Stage", direction: "asc" }],
      aggregates: [{ field: "Amount", function: "sum" }],
      sort: null,
      folder: "",
      ...input,
    },
    { idempotencyKey: crypto.randomUUID() },
  );
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}
async function saved(id: string) {
  const stored = await storedInput(backend().context(), id);
  if (!stored) throw new Error("Report missing");
  return stored.input;
}
async function deal(name: string, Amount: number | null, Stage: string) {
  const records = backend().records();
  const account = await records.create("Accounts", { Account_Name: "RT account" });
  await records.create("Deals", {
    Deal_Name: `RT ${name}`,
    Account_Name: { module: "Accounts", id: account.id },
    Amount,
    Stage,
    Closing_Date: "2026-03-01",
  });
}

describe("report list", () => {
  it("lists the ready-made reports without invented people or dates, in the user's language", async () => {
    await openList();
    expect(listed()).toHaveLength(66);
    expect(listed().slice(0, 3)).toEqual([
      "Top 10 Templates by Click Rate",
      "Top 10 Templates by Open Rate",
      "Email and Activities Analytics Report",
    ]);
    const row = screen.getByRole("row", { name: /Bounce Report/ });
    expect(row.textContent).toContain("Bounced emails with the reason");
    expect(within(row).getAllByRole("cell").at(-1)?.textContent).toBe("-");
    await openList("tr");
    expect(
      screen.getByRole("link", { name: "Tıklama Oranına Göre En İyi 10 Şablon" }),
    ).toBeTruthy();
  });

  it("searches, and filters by category and folder", async () => {
    await saveReport({ name: "Mine", folder: "Team" });
    backend().signInAs("member");
    await saveReport({ name: "Theirs" });
    backend().signInAs("admin");
    const user = await openList();
    await user.type(screen.getByRole("textbox", { name: "Search All Reports" }), "key acc");
    expect(listed()).toEqual(["Key Accounts"]);
    await user.clear(screen.getByRole("textbox", { name: "Search All Reports" }));
    await choose(user, "All Reports", "My Reports");
    expect(screen.getByRole("textbox", { name: "Search My Reports" })).toBeTruthy();
    expect(listed()).toEqual(["Mine"]);
    await choose(user, "My Reports", "Shared Reports");
    expect(screen.getByRole("textbox", { name: "Search Shared Reports" })).toBeTruthy();
    expect(listed()).toEqual(["Theirs"]);
    await choose(user, "Shared Reports", "Team");
    expect(screen.getByRole("textbox", { name: "Search Team" })).toBeTruthy();
    expect(listed()).toEqual(["Mine"]);
    await choose(user, "Team", "Meeting Reports");
    expect(screen.getByRole("textbox", { name: "Search Meeting Reports" })).toBeTruthy();
    expect(listed()).toHaveLength(6);
    await choose(user, "Meeting Reports", "Scheduled Reports");
    expect(screen.getByRole("textbox", { name: "Search Scheduled Reports" })).toBeTruthy();
    expect(listed()).toEqual([]);

    const trUser = await openList("tr");
    expect(screen.getByRole("textbox", { name: "Tüm Raporlar ara" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Tüm Raporlar ara")).toBeTruthy();
    await choose(trUser, "Tüm Raporlar", "Raporlarım");
    expect(screen.getByPlaceholderText("Raporlarım ara")).toBeTruthy();
    await choose(trUser, "Raporlarım", "Toplantı Raporları");
    expect(screen.getByPlaceholderText("Toplantı Raporları ara")).toBeTruthy();
    await choose(trUser, "Toplantı Raporları", "Team");
    expect(screen.getByPlaceholderText("Team ara")).toBeTruthy();
  });

  it("searches folders with a selected option and leaves management reachable", async () => {
    const user = await openList();
    await user.click(screen.getByRole("button", { name: /^All Reports$/ }));
    const folderMenu = within(await screen.findByRole("dialog"));
    expect(
      folderMenu.getByRole("option", { name: "All Reports" }).getAttribute("aria-selected"),
    ).toBe("true");
    await user.type(folderMenu.getByRole("textbox", { name: "Search Folder" }), "my reports");
    expect(folderMenu.getAllByRole("option")).toHaveLength(1);
    expect(folderMenu.getByRole("button", { name: "Manage Folders" })).toBeTruthy();
    const mine = folderMenu.getByRole("option", { name: "My Reports" });
    mine.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /^My Reports$/ })).toBeTruthy();
  });

  it("keeps the ready-made folders in their order, and lets each person hide and move them", async () => {
    const user = await openList();
    const folders = async () => {
      await user.click(screen.getByRole("button", { name: "All Reports" }));
      const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
      return names.slice(7);
    };
    expect((await folders()).slice(0, 3)).toEqual([
      "Account and Contact Reports",
      "Deal Reports",
      "Lead Reports",
    ]);
    await user.click(screen.getByRole("button", { name: "Manage Folders" }));
    const panel = await screen.findByRole("dialog", { name: "Manage Folders" });
    await user.click(within(panel).getByRole("checkbox", { name: "Deal Reports" }));
    within(panel)
      .getByRole("button", { name: /^Move Lead Reports/ })
      .focus();
    await user.keyboard("{ArrowUp}{ArrowUp}");
    await user.click(within(panel).getByRole("button", { name: "Close" }));
    expect((await folders()).slice(0, 3)).toEqual([
      "Lead Reports",
      "Account and Contact Reports",
      "Campaign Reports",
    ]);
  });

  it("shows the folder of a report and takes the report out as a file", async () => {
    const user = await openList();
    await rowAction(user, "Bounce Report", "Export");
    await waitFor(() => expect(files.map(({ name }) => name)).toEqual(["Bounce Report.xlsx"]));
    await rowAction(user, "Bounce Report", "Show Enclosing Folder");
    await waitFor(() => expect(listed()).toHaveLength(7));
  });

  it("stops a list export and explains when the report's saved view is gone", async () => {
    const service = backend().records();
    const view = await service.createView("Deals", {
      name: "Private filter",
      columns: ["Deal_Name"],
      criteria: null,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    await saveReport({ quickViewId: view.id });
    await service.deleteView("Deals", view.id);
    const user = await openList();
    await rowAction(user, "Pipeline", "Export");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The selected list view is unavailable. The report shows no records.",
    );
    expect(files).toHaveLength(0);
  });

  it("exports a chained report from the list with the record count heading and the rows as total", async () => {
    const service = backend().records();
    const account = await service.create("Accounts", { Account_Name: "Export chain" });
    const deal = await service.create("Deals", {
      Deal_Name: "Export detail",
      Stage: "Qualification",
      Closing_Date: "2026-03-01",
      Account_Name: { module: "Accounts", id: account.id },
    });
    for (const Note_Content of ["First detail", "Second detail"])
      await service.create("Notes", { Note_Content, Parent_Id: { module: "Deals", id: deal.id } });
    const deals: ReportRelation = {
      module: "Deals",
      link: "Account_Name",
      type: "child",
      include: "all",
    };
    const notes: ReportRelation = {
      module: "Notes",
      link: "Parent_Id",
      type: "child",
      include: "all",
      from: relationKey(deals),
    };
    await saveReport({
      module: "Accounts",
      columns: ["Account_Name"],
      criteria: { field: "Account_Name", comparator: "equal", value: "Export chain" },
      grouping: [],
      aggregates: [],
      related: [deals, notes],
    });
    const user = await openList();
    await rowAction(user, "Pipeline", "Export");
    await waitFor(() => expect(files).toHaveLength(1));
    const sheet = await files[0]?.blob.text();
    expect(sheet).toContain("Record Count");
    expect(sheet).not.toContain("Row Count");
    expect(sheet).toMatch(/Grand Total<\/t><\/is><\/c><c[^>]+><v>2<\/v>/);
  });

  it("lists folders in Turkish alphabetical order", async () => {
    for (const folder of ["İbrahim", "Ilgaz", "Çınar", "Cem"])
      await saveReport({ name: `In ${folder}`, folder });
    const user = await openList();
    await user.click(screen.getByRole("button", { name: "All Reports" }));
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
    const mine = names.filter((name) => ["İbrahim", "Ilgaz", "Çınar", "Cem"].includes(name ?? ""));
    expect(mine).toEqual(["Cem", "Çınar", "Ilgaz", "İbrahim"]);
  });

  it("keeps favourites and the last view per person", async () => {
    const user = await openList();
    await user.click(screen.getByRole("button", { name: "Add Lost Deals to favorites" }));
    await screen.findByRole("button", { name: "Remove Lost Deals from favorites" });
    await openReport("sample-report-67");
    await waitFor(async () => {
      const items = await listReportItems(backend().context());
      expect(items.find((item) => item.id === "sample-report-67")?.lastViewedAt).toBeTruthy();
    });
    const again = await openList();
    await choose(again, "All Reports", "Favorites");
    expect(listed()).toEqual(["Lost Deals"]);
    await choose(again, "Favorites", "Recently Viewed");
    expect(listed()).toEqual(["Number of Check-Ins by Salesperson"]);
    backend().signInAs("member");
    const other = await openList();
    await choose(other, "All Reports", "Favorites");
    expect(listed()).toEqual([]);
  });

  it("clones, deletes and restores a report", async () => {
    await saveReport();
    const user = await openList();
    await rowAction(user, "Pipeline", "Clone");
    await screen.findByRole("link", { name: "Pipeline (copy)" });
    await rowAction(user, "Pipeline", "Clone");
    await screen.findByRole("link", { name: "Pipeline (copy) 2" });
    await rowAction(user, "Pipeline", "Delete");
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(screen.queryByRole("link", { name: "Pipeline" })).toBeNull());
    await choose(user, "All Reports", "Recently Deleted");
    expect(listed()).toEqual(["Pipeline"]);
    await rowAction(user, "Pipeline", "Restore");
    await waitFor(() => expect(listed()).toEqual([]));
    await choose(user, "Recently Deleted", "My Reports");
    expect([...listed()].sort()).toEqual(["Pipeline", "Pipeline (copy)", "Pipeline (copy) 2"]);
  });

  it("moves and deletes the chosen reports, ready-made ones included", async () => {
    await saveReport({ folder: "Team" });
    const user = await openList("tr");
    const pick = (name: string) =>
      user.click(screen.getByRole("checkbox", { name: `${name} raporunu seç` }));
    await pick("Pipeline");
    await pick("Kayıp Satış Fırsatları");
    expect(screen.getByRole("status").textContent).toBe("2 rapor seçildi");
    await user.click(screen.getByRole("button", { name: "Klasöre Taşı" }));
    await user.click(await screen.findByRole("menuitem", { name: "Team" }));
    const items = async () => listReportItems(backend().context());
    await waitFor(async () =>
      expect((await items()).filter(({ folder }) => folder === "Team")).toHaveLength(2),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    // A saved report may stand in a ready-made folder, too.
    await pick("Pipeline");
    await user.click(screen.getByRole("button", { name: "Klasöre Taşı" }));
    await user.click(await screen.findByRole("menuitem", { name: "Müşteri Adayı Raporları" }));
    await waitFor(async () =>
      expect((await items()).find(({ name }) => name === "Pipeline")).toMatchObject({
        folder: "",
        systemFolder: "lead",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    await pick("Kayıp Satış Fırsatları");
    await user.click(screen.getByRole("button", { name: "Temizle" }));
    await pick("Pipeline");
    await pick("Kayıp Satış Fırsatları");
    await user.click(screen.getByRole("button", { name: "Sil" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/^2 rapor silinsin mi/)).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Sil" }));
    await waitFor(() => expect(listed()).toHaveLength(65));
    await choose(user, "Tüm Raporlar", "Kısa Süre Önce Silinen");
    expect([...listed()].sort()).toEqual(["Kayıp Satış Fırsatları", "Pipeline"]);
    // Nobody but an administrator is told about a deleted ready-made report.
    backend().signInAs("member");
    expect((await items()).filter(({ deleted }) => deleted)).toEqual([]);
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("edits a ready-made report for everybody and keeps its texts in both languages", async () => {
    const id = "sample-report-67";
    const ctx = backend().context();
    const { default: EditPage } = await import(
      "@/app/crm/[orgSlug]/tab/Reports/[reportId]/edit/page"
    );
    const open = async () => {
      cleanup();
      const page = await EditPage({ params: Promise.resolve({ orgSlug: "org", reportId: id }) });
      render(<LanguageProvider language="tr">{page}</LanguageProvider>);
      return userEvent.setup();
    };
    const before = (await listReportItems(ctx)).find((item) => item.id === id);
    let user = await open();
    expect((await screen.findByRole("heading", { level: 1 })).textContent).not.toBe(before?.name);
    const [column] = (await runStoredReport(ctx, id))?.columns ?? [];
    await (await saveAs(user, undefined, "tr")).confirm();
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/crm/org/tab/Reports/${id}`));
    const kept = (await listReportItems(ctx)).find((item) => item.id === id);
    expect(kept).toEqual(before);
    expect((await runStoredReport(ctx, id))?.columns[0]).toEqual(column);

    user = await open();
    const renamed = await saveAs(user, "Ziyaretler", "tr");
    assign.mockReset();
    await renamed.confirm();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    backend().signInAs("member");
    await openList();
    expect(listed()).toContain("Ziyaretler");
    expect(
      await builderActions.save({ ...(await saved(id)), name: "No" }, { id, expectedRevision: 2 }),
    ).toEqual({ ok: false, error: { code: "forbidden" } });
    // Without stored conditions for all it does, a report keeps its content.
    backend().signInAs("admin");
    const fixed = (await listReportItems(ctx)).find((item) => item.canManage && !item.canEdit);
    if (!fixed) throw new Error("No fixed report");
    expect(
      await builderActions.save(
        { ...(await saved(id)), name: "No" },
        { id: fixed.id, expectedRevision: 0 },
      ),
    ).toEqual({ ok: false, error: { code: "validation" } });
  });

  it("offers a member only what the profile and ownership allow", async () => {
    await saveReport();
    backend().signInAs("member");
    await saveReport({ name: "Own" });
    await openList();
    await userEvent.click(screen.getByRole("button", { name: "Report actions: Pipeline" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Run",
      "Clone",
      "Export",
    ]);
    backend().feature.manage = false;
    backend().hiddenModules.add("Deals");
    await openList();
    expect(screen.queryByRole("button", { name: "Create Report" })).toBeNull();
    // Reports on a module the profile cannot view are not even named, also as a related module.
    expect(listed()).toHaveLength(48);
    expect(listed()).not.toContain("Campaigns Revenue Report");
    const [stored] = (await backend()
      .ports.reports.list(backend().context())
      .then((result) => (result.ok ? result.value : []))) as { id: string }[];
    expect(await itemActions.refresh(stored?.id ?? "")).toEqual({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await itemActions.remove(stored?.id ?? "")).toEqual({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("shows a safe error when the list cannot be read and recovers on retry", async () => {
    render(
      <ReportsScreen
        orgSlug="org"
        userId="admin"
        canManage
        canExport
        initialReports={null}
        actions={itemActions}
        builderActions={builderActions}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Reports could not be loaded.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listed()).toHaveLength(66));
  });
});

describe("report builder", () => {
  it("opens modules before design and keeps the preview display controls available", async () => {
    await deal("Preview", 10, "Qualification");
    const user = await openList();
    await user.click(screen.getByRole("button", { name: "Create Report" }));
    const dialog = await screen.findByRole("dialog", { name: "Create Report" });
    const proceed = within(dialog).getByRole("button", { name: "Continue" });
    expect(proceed).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("button", { name: /Select Primary Module/ }));
    await user.click(await screen.findByRole("option", { name: "Deals" }));
    await user.click(proceed);
    expect(await screen.findByRole("heading", { name: "Select Related Modules" })).toBeTruthy();
    expect(screen.getByText("Parent Module")).toBeTruthy();
    expect(screen.getByText("Child Module")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByRole("tab", { name: "Columns" }).getAttribute("aria-selected")).toBe("true");
    expect(
      within(screen.getByRole("region", { name: "Row Groups" })).getByText("No Group Selected"),
    ).toBeTruthy();
    const preview = screen.getByRole("region", { name: "Preview" });
    const record = await within(preview).findByRole("cell", { name: "RT Preview" });
    expect(record.hasAttribute("data-report-record-name")).toBe(true);
    await user.click(within(preview).getByRole("button", { name: "Show details" }));
    await user.click(await screen.findByRole("checkbox", { name: "Detail Rows" }));
    expect(within(preview).queryByRole("cell", { name: "RT Preview" })).toBeNull();
  });

  it("creates a grouped report with totals through the screen and keeps it editable", async () => {
    await deal("a", 10, "Qualification");
    await deal("b", 32, "Qualification");
    await deal("c", 100, "Closed Won");
    const user = await openList();
    await user.click(screen.getByRole("button", { name: "Create Report" }));
    await user.click(await screen.findByRole("button", { name: /Select Primary Module/ }));
    await user.click(await screen.findByRole("option", { name: "Deals" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    // The columns of the usual list are there already.
    const panel = await tick(user, "Columns");
    expect(within(panel).getByRole("checkbox", { name: "Deal Name" })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    await user.type(screen.getByRole("searchbox", { name: "Search fields" }), "deal name");
    await user.click(screen.getByRole("checkbox", { name: "Deal Name" }));
    await done(user);
    const filter = await openFilter(user);
    await user.selectOptions(screen.getByRole("combobox", { name: "Field 1" }), "Deal_Name");
    await user.selectOptions(screen.getByRole("combobox", { name: "Operator 1" }), "starts_with");
    await user.type(screen.getByRole("textbox", { name: "Value 1" }), "RT ");
    await user.click(within(filter).getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("tab", { name: "Columns" }));
    await tick(user, "Row Groups", "Stage", "Closing Date");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Closing Date period" }),
      "quarter",
    );
    await done(user);
    await tick(user, "Aggregate Columns", "Sum of Amount");
    await done(user);
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "Deal_Name");
    await user.click(screen.getByRole("button", { name: "Run" }));
    const preview = await screen.findByRole("region", { name: "Report results" });
    await within(preview).findByRole("table");
    expect(within(preview).getByRole("rowheader", { name: "Qualification (2)" })).toBeTruthy();
    // The quarter's subtotal, the stage's below it, and the whole at the end.
    const sums = within(preview)
      .getAllByRole("row")
      .map((row) => row.textContent ?? "")
      .filter((text) => text.includes("Sum:"));
    expect(sums.map((text) => /[\d,]+\.\d\d$/.exec(text)?.[0])).toEqual([
      "42.00",
      "42.00",
      "100.00",
      "100.00",
      "142.00",
    ]);
    expect(sums.at(-1)).toContain("Grand Total (3)");
    const { dialog, confirm } = await saveAs(user, "By stage");
    // A new report needs a folder.
    expect(within(dialog).getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("button", { name: "+ Create Folder" }));
    await user.type(within(dialog).getByRole("textbox", { name: /Folder/ }), "Mine");
    await confirm();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const saved = await backend().ports.reports.list(backend().context());
    if (!saved.ok || !saved.value[0]) throw new Error("Not saved");
    expect(saved.value[0]).toMatchObject({
      name: "By stage",
      folder: "Mine",
      columns: ["Deal_Name"],
      grouping: [
        { field: "Stage", direction: "asc" },
        { field: "Closing_Date", direction: "asc", unit: "quarter" },
      ],
      aggregates: [{ field: "Amount", function: "sum" }],
      sort: { field: "Deal_Name", direction: "asc" },
    });
    expect(assign).toHaveBeenCalledWith(`/crm/org/tab/Reports/${saved.value[0].id}`);

    cleanup();
    render(
      <ReportEditScreen
        orgSlug="org"
        definition={saved.value[0]}
        folders={[]}
        actions={builderActions}
      />,
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Row group 1 order" }),
      "Highest summary first",
    );
    await user.click(screen.getByRole("button", { name: "Edit Row Groups" }));
    expect(screen.getByRole("combobox", { name: "Closing Date period" })).toHaveProperty(
      "value",
      "quarter",
    );
    await user.click(screen.getByRole("checkbox", { name: "Closing Date" }));
    await done(user);
    await (await saveAs(user)).confirm();
    await waitFor(async () => {
      const now = await backend().ports.reports.get(backend().context(), saved.value[0]?.id ?? "");
      expect(now.ok && now.value.grouping).toEqual([
        { field: "Stage", direction: "desc", by: "summary" },
      ]);
    });
  });

  it("reads numbers and days in the organization format, comparing days in its zone", async () => {
    await deal("yes", 2500.5, "Qualification");
    await deal("no", 2500, "Qualification");
    const { id } = await saveReport();
    const definition = await backend().ports.reports.get(backend().context(), id);
    if (!definition.ok) throw new Error("Report missing");
    cleanup();
    render(
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        <ReportEditScreen
          orgSlug="org"
          definition={{ ...definition.value, criteria: null }}
          folders={[]}
          actions={builderActions}
        />
      </FormatProvider>,
    );
    const user = userEvent.setup();
    const filter = await openFilter(user);
    const take = within(filter).getByRole("button", { name: "Save" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Field 1" }), "Amount");
    const amount = () => screen.getByRole("textbox", { name: "Value 1" });
    await user.type(amount(), "1.23.4");
    expect(take).toHaveProperty("disabled", true);
    await user.clear(amount());
    await user.type(amount(), "2.500,50");
    await user.click(screen.getByRole("button", { name: "+ Add condition" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Field 2" }), "Created_Time");
    const day = () => screen.getByRole("textbox", { name: "Value 2" });
    await user.type(day(), "31.02.2026");
    expect(take).toHaveProperty("disabled", true);
    await user.clear(day());
    const today = zonedDay(new Date(), "Europe/Istanbul");
    await user.type(day(), today.split("-").reverse().join("."));
    await user.click(take);
    await user.click(screen.getByRole("button", { name: "Run" }));
    const preview = await screen.findByRole("region", { name: "Report results" });
    expect(await within(preview).findByRole("cell", { name: "RT yes" })).toBeTruthy();
    expect(within(preview).queryByRole("cell", { name: "RT no" })).toBeNull();
  });

  it("keeps nested stored conditions when something else is edited", async () => {
    const criteria = {
      groupOperator: "and" as const,
      group: [
        { field: "Deal_Name", comparator: "starts_with" as const, value: "RT " },
        {
          groupOperator: "or" as const,
          group: [
            { field: "Amount", comparator: "equal" as const, value: 1 },
            { field: "Amount", comparator: "equal" as const, value: 2 },
          ],
        },
      ],
    };
    const definition = await saveReport({ criteria });
    render(
      <ReportEditScreen
        orgSlug="org"
        definition={definition}
        folders={[]}
        actions={builderActions}
      />,
    );
    await (await saveAs(userEvent.setup(), "Pipeline 2")).confirm();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const now = await backend().ports.reports.get(backend().context(), definition.id);
    expect(now.ok && now.value).toMatchObject({ name: "Pipeline 2", criteria });
  });

  it("reports a save on an outdated copy instead of overwriting it", async () => {
    const definition = await saveReport();
    const { id, revision, createdAt, updatedAt, createdBy, updatedBy, ...input } = definition;
    const other = await builderActions.save(
      { ...input, name: "Changed" },
      { id, expectedRevision: revision },
    );
    expect(other.ok).toBe(true);
    render(
      <ReportEditScreen
        orgSlug="org"
        definition={definition}
        folders={[]}
        actions={builderActions}
      />,
    );
    await (await saveAs(userEvent.setup())).confirm();
    expect((await screen.findByRole("alert")).textContent).toContain("Reload");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("a report nobody changed", () => {
  const open = (definition: Parameters<typeof ReportEditScreen>[0]["definition"]) =>
    render(
      <LanguageProvider language="tr">
        <ReportEditScreen
          orgSlug="org"
          definition={definition}
          folders={[]}
          actions={builderActions}
        />
      </LanguageProvider>,
    );
  const own = (name: string, fields: Record<string, unknown>) => ({ [name]: fields });
  const deals = { type: "child", module: "Deals", link: "Account_Name", include: "matching" };
  const kinds: Record<string, Record<string, unknown>> = {
    ...own("a time frame, a person and a list of days", {
      criteria: {
        groupOperator: "or",
        group: [
          {
            field: "Closing_Date",
            comparator: "equal",
            value: { token: "PERIOD", name: "CURRENT_FQ" },
          },
          { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
          { field: "Closing_Date", comparator: "between", value: ["2026-01-01", "2026-02-01"] },
        ],
      },
    }),
    ...own("a single condition inside a group", {
      criteria: {
        groupOperator: "or",
        group: [{ field: "Stage", comparator: "is_empty", value: null }],
      },
    }),
    ...own("three levels, an order by summary and many summaries", {
      columns: ["Amount", "Deal_Name", "Closing_Date"],
      grouping: [
        { field: "Stage", direction: "desc", by: "summary" },
        { field: "Closing_Date", direction: "desc", unit: "week" },
        { field: "Owner", direction: "asc" },
      ],
      aggregates: ["min", "max", "average", "sum"].map((name) => ({
        field: "Amount",
        function: name,
      })),
      sort: { field: "Modified_Time", direction: "desc" },
      folder: "Benim klasörüm",
      description: "Satır  sonu ",
    }),
    ...own("a condition across modules", {
      module: "Accounts",
      columns: ["Account_Name", "Deals<Account_Name.Amount"],
      criteria: {
        groupOperator: "or",
        group: [
          { field: "Deals<Account_Name.Stage", comparator: "equal", value: "Closed Won" },
          { field: "Account_Name", comparator: "contains", value: "RT" },
        ],
      },
      grouping: [{ field: "Deals<Account_Name.Closing_Date", direction: "asc", unit: "year" }],
      aggregates: [{ field: "Deals<Account_Name.Amount", function: "sum" }],
      related: [deals],
    }),
  };

  it.each(Object.entries(kinds))("is stored as it was: %s", async (_, input) => {
    const definition = await saveReport(input);
    const before = await saved(definition.id);
    open(definition);
    await (await saveAs(userEvent.setup(), undefined, "tr")).confirm();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(await saved(definition.id)).toEqual(before);
  });

  it("is stored as it was: every ready-made one", async () => {
    const wrong: string[] = [];
    for (const report of READY_MADE_REPORTS.filter((item) => isCloneable(item) && !item.needs)) {
      const before = deliveredReport(report);
      open({ ...before, id: report.id, revision: 0 });
      try {
        await (await saveAs(userEvent.setup(), undefined, "tr")).confirm();
        await waitFor(() => expect(assign).toHaveBeenCalled());
        expect(await saved(report.id)).toEqual(before);
      } catch (error) {
        wrong.push(`${report.id}: ${String(error).slice(0, 300)}`);
      }
      assign.mockReset();
      cleanup();
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

describe("the editor", () => {
  const edit = async (input: Record<string, unknown> = {}, actions = builderActions) => {
    const definition = await saveReport(input);
    render(
      <ReportEditScreen
        orgSlug="org"
        definition={definition}
        folders={["Mine"]}
        actions={actions}
      />,
    );
    return { user: userEvent.setup(), definition };
  };

  it("shows a matrix as soon as there are column groups, and stores them", async () => {
    await deal("a", 10, "Qualification");
    await deal("b", 32, "Qualification");
    await deal("c", 100, "Closed Won");
    const { user, definition } = await edit();
    await tick(user, "Column Groups", "Account Name");
    expect(screen.getByRole("checkbox", { name: "Stage" })).toHaveProperty("disabled", true);
    await done(user);
    const preview = await screen.findByRole("region", { name: "Preview" });
    await within(preview).findByRole("row", { name: /^Account Name RT account/ });
    const text = (name: RegExp) =>
      within(within(preview).getByRole("row", { name }))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(text(/^Qualification/).slice(-2)).toEqual(["2", expect.stringContaining("42.00")]);
    expect(text(/^Grand Total/).slice(-2)).toEqual(["3", expect.stringContaining("142.00")]);
    await (await saveAs(user)).confirm();
    await waitFor(async () =>
      expect((await saved(definition.id)).grouping).toEqual([
        { field: "Stage", direction: "asc" },
        { field: "Account_Name", direction: "asc", axis: "column" },
      ]),
    );
  });

  it("previews the first rows only, and all of them after Run", async () => {
    for (let at = 0; at < 25; at++) await deal(`${at}`, 1, "Qualification");
    const { user } = await edit();
    const preview = await screen.findByRole("region", { name: "Preview" });
    await within(preview).findByText("Grand Total (20)");
    expect(within(preview).getByText(/limited number of rows/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Run" }));
    await screen.findByText("Grand Total (25)");
    expect(screen.getByText("Total records: 25")).toBeTruthy();
    expect(screen.queryByText(/limited number of rows/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("region", { name: "Preview" })).toBeTruthy();
  });

  it("shows only the answer to the newest question, however late an older one comes", async () => {
    await deal("a", 10, "Qualification");
    const waiting: (() => void)[] = [];
    const run = vi.fn(async (...question: Parameters<typeof builderActions.run>) => {
      const answer = await builderActions.run(...question);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return answer;
    });
    const { user } = await edit({ grouping: [] }, { ...builderActions, run });
    await waitFor(() => expect(waiting).toHaveLength(1));
    await tick(user, "Columns", "Stage");
    await done(user);
    await waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]?.();
    await screen.findByRole("columnheader", { name: /^Stage/ });
    waiting[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("columnheader", { name: /^Stage/ })).toBeTruthy();
  });

  it("moves a column with the keyboard and orders the rows from a heading", async () => {
    await deal("a", 10, "Qualification");
    await deal("b", 32, "Qualification");
    const { user } = await edit({ grouping: [], aggregates: [] });
    const handle = await screen.findByRole("button", { name: /^Move Deal Name.*arrow/ });
    handle.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /^Move Deal Name.*arrow/ }),
    );
    await user.click(await screen.findByRole("button", { name: "Sort by Deal Name" }));
    await user.click(await screen.findByRole("menuitem", { name: "Descending" }));
    const preview = screen.getByRole("region", { name: "Preview" });
    await waitFor(() => {
      const [head, first] = within(preview).getAllByRole("row");
      expect(within(head as HTMLElement).getAllByRole("columnheader")[1]?.ariaSort).toBeDefined();
      expect(first?.textContent).toContain("RT b");
      expect(first?.textContent?.startsWith("RT b")).toBe(false);
    });
  });

  it("moves a column without dragging or a keyboard", async () => {
    const { user, definition } = await edit();
    await user.click(await screen.findByRole("button", { name: "Move Amount up" }));
    expect(screen.getByRole("button", { name: "Move Amount up" })).toHaveProperty("disabled", true);
    await (await saveAs(user)).confirm();
    await waitFor(async () =>
      expect((await saved(definition.id)).columns).toEqual(["Amount", "Deal_Name"]),
    );
  });

  it("warns before a reload or a link drops changes, and not without any", async () => {
    const { user } = await edit();
    const order = await screen.findByRole("combobox", { name: "Row group 1 order" });
    const reload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(reload()).toBe(true);
    await user.selectOptions(order, "Descending");
    expect(reload()).toBe(false);
  });

  it("asks before it drops changes, and leaves at once without any", async () => {
    const { user } = await edit({}, builderActions);
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Row group 1 order" }),
      "Descending",
    );
    await user.click(cancel);
    const question = await screen.findByRole("alertdialog", { name: "Discard changes?" });
    await user.click(within(question).getByRole("button", { name: "No" }));
    expect(assign).not.toHaveBeenCalled();
    await user.click(cancel);
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
  });
});

describe("report result", () => {
  it("hides the rows but not the sums, and exports what it shows", async () => {
    await deal("=1+1", 10.5, "Qualification");
    await deal("b", 1000, "Closed Won");
    const { id } = await saveReport();
    const user = await openReport(id);
    expect(screen.getByRole("cell", { name: "RT b" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide Details" }));
    expect(screen.queryByRole("cell", { name: "RT b" })).toBeNull();
    const group = screen.getByRole("rowheader", { name: "Qualification (1)" });
    expect(group.closest("tr")?.textContent).toContain("10.50");

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(await screen.findByRole("menuitem", { name: "CSV, as shown" }));
    await waitFor(() => expect(files).toHaveLength(1));
    expect(files[0]?.name).toBe("Pipeline.csv");
    const lines = ((await files[0]?.blob.text()) ?? "").replace("\ufeff", "").trim().split(/\r?\n/);
    expect(lines).toEqual([
      "Stage,Deal Name,Amount,Record Count,Sum of Amount (TRY)",
      "Qualification,RT =1+1,10.5",
      ",Subtotal,,1,10.5",
      "Closed Won,RT b,1000",
      ",Subtotal,,1,1000",
      "Grand Total,,,2,1010.5",
    ]);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(await screen.findByRole("menuitem", { name: "Excel, details only" }));
    await waitFor(() => expect(files).toHaveLength(2));
    expect(files[1]?.name).toBe("Pipeline.xlsx");
    const sheet = (await files[1]?.blob.text()) ?? "";
    expect(sheet).toContain("<v>1000</v>");
    expect(sheet).toContain("Closed Won");
  });

  it("refreshes, and withholds the export from a profile without it", async () => {
    await deal("a", 1, "Qualification");
    const { id } = await saveReport();
    const user = await openReport(id);
    await deal("b", 2, "Qualification");
    await user.click(screen.getByRole("button", { name: "Refresh report" }));
    expect(await screen.findByRole("cell", { name: "RT b" })).toBeTruthy();
    backend().signInAs("member");
    backend().feature.export = false;
    await openReport(id);
    // They may still copy the report, but neither take it out as a file nor by mail.
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual(["Clone"]);
    expect(await itemActions.export(id)).toEqual({ ok: false, error: { code: "forbidden" } });
  });

  it("explains columns without data in the user's language", async () => {
    await openReport("sample-report-59", "tr");
    expect(
      screen.getByText(/Bu uygulama şunları kaydetmiyor: Şablon Adı, Gönderildi, Geri Dönen/),
    ).toBeTruthy();
    // Nothing of it comes from records, so there is nothing to narrow or to draw.
    expect(screen.queryByRole("button", { name: "Filtre" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Grafik Oluştur" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Açılan" })).toBeTruthy();
  });
});
