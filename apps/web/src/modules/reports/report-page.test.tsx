import { toClientPermissions } from "@crm/core/access";
import type { ReportChart, ReportInput } from "@crm/core/definitions";
import { DOTTED_DAY_FIRST_FORMAT } from "@crm/core/format";
import type { Criteria, RecordInput } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PermissionsProvider } from "@/lib/access/permissions";
import { reportBuilderActions, reportItemActions } from "@/lib/definitions/bound-actions";
import {
  listReportItems,
  reportAccess,
  runStoredReport,
  storedInput,
} from "@/lib/definitions/reports";
import { FormatProvider } from "@/lib/format-context";
import { ReportBuilder } from "./report-builder";
import { ReportResultScreen } from "./report-result-screen";
import { createReportBackend, type ReportBackend } from "./test-backend";

// Only storage and sign-in are replaced; see `test-backend.ts`.
const holder = vi.hoisted(() => ({ backend: null as unknown }));
const backend = () => holder.backend as ReportBackend;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/session", () => ({ requireOrgContext: async () => backend().context() }));
vi.mock("@/lib/records", () => ({ getRecordService: () => backend().records() }));
vi.mock("@/lib/format-settings", () => ({
  loadUserFormat: async () => ({ timeZone: "Europe/Istanbul" }),
}));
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
beforeEach(() => {
  holder.backend = createReportBackend();
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const actions = reportItemActions("org");
type User = ReturnType<typeof userEvent.setup>;
async function open(id: string, language: "en" | "tr" = "en"): Promise<User> {
  cleanup();
  const ctx = backend().context();
  const result = await runStoredReport(ctx, id);
  const item = (await listReportItems(ctx)).find((row) => row.id === id);
  if (!result || !item) throw new Error("Report missing");
  render(
    <LanguageProvider language={language}>
      <FormatProvider
        format={{ ...DOTTED_DAY_FIRST_FORMAT, language, timeZone: "Europe/Istanbul" }}
      >
        <ReportResultScreen
          orgSlug="org"
          initialResult={result}
          item={item}
          canExport={(await reportAccess(ctx)).canExport}
          actions={actions}
        />
      </FormatProvider>
    </LanguageProvider>,
  );
  return userEvent.setup();
}
async function save(input: Partial<ReportInput> = {}): Promise<string> {
  const result = await reportBuilderActions("org").save(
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
  return result.value.id;
}
async function deal(name: string, Amount: number, Stage: string, input: RecordInput = {}) {
  const records = backend().records();
  const account = await records.create("Accounts", { Account_Name: "RT account" });
  await records.create("Deals", {
    Deal_Name: `RT ${name}`,
    Account_Name: { module: "Accounts", id: account.id },
    Amount,
    Stage,
    Closing_Date: "2026-03-01",
    ...input,
  });
}
const table = () => screen.getAllByRole("table").at(-1) as HTMLElement;
const total = () => screen.getByText(/^Sum of Amount: /).textContent;
const names = () =>
  within(table())
    .queryAllByRole("cell")
    .map((cell) => cell.textContent ?? "")
    .filter((text) => text.startsWith("RT "))
    .sort();

describe("filter inside a report", () => {
  it("narrows rows, totals and the export, and gives everything back on Clear", async () => {
    await deal("a", 10, "Qualification", { Closing_Date: "2026-03-01" });
    await deal("b", 200, "Qualification", { Closing_Date: "2026-04-01" });
    await deal("c", 3000, "Closed Won", { Closing_Date: "2026-04-30" });
    const id = await save();
    const user = await open(id);
    expect(total()).toContain("3.210,00");

    await user.click(screen.getByRole("button", { name: "Filter" }));
    const panel = screen.getByRole("region", { name: "Filter" });
    const field = await within(panel).findByLabelText("Field 1");
    const offered = within(field).getAllByRole("option");
    expect(offered.map((option) => option.textContent)).toContain("Closing Date");
    // Text and number fields are for the conditions of the report itself.
    expect(offered.map((option) => option.textContent)).not.toContain("Amount");
    const apply = within(panel).getByRole("button", { name: "Apply Filter" });
    expect(apply).toHaveProperty("disabled", true);
    await user.selectOptions(field, "Closing Date");
    await user.selectOptions(within(panel).getByLabelText("Operator 1"), "between");
    const [from, to] = within(panel).getAllByRole("textbox");
    await user.type(from as HTMLElement, "01.04.2026");
    await user.type(to as HTMLElement, "30.04.2026");
    await user.keyboard("{Escape}");
    await user.click(apply);

    await waitFor(() => expect(names()).toEqual(["RT b", "RT c"]));
    expect(screen.getByText("Records: 2")).toBeTruthy();
    expect(total()).toContain("3.200,00");
    expect(screen.getByText("Closing Date", { selector: "strong" })).toBeTruthy();
    const exported = await actions.export(id, {
      field: "Closing_Date",
      comparator: "between",
      value: ["2026-04-01", "2026-04-30"],
    });
    expect(exported.ok && exported.value.totals).toEqual([3200]);
    // A refresh keeps the filter; a new record that fits it appears.
    await deal("d", 5, "Closed Won", { Closing_Date: "2026-04-15" });
    await deal("e", 5, "Closed Won", { Closing_Date: "2026-05-01" });
    await user.click(screen.getByRole("button", { name: "Refresh report" }));
    await waitFor(() => expect(names()).toEqual(["RT b", "RT c", "RT d"]));
    await user.click(screen.getByRole("button", { name: "Clear the filter" }));
    await waitFor(() => expect(names()).toHaveLength(5));
    expect(screen.queryByText("Filter By")).toBeNull();
  });

  it("filters by a field of a related module and by a ready-made report", async () => {
    await deal("a", 10, "Qualification");
    const id = await save({
      related: [{ type: "parent", module: "Accounts", link: "Account_Name", include: "all" }],
    });
    const user = await open(id, "tr");
    await user.click(screen.getByRole("button", { name: "Filtrele" }));
    const panel = screen.getByRole("region", { name: "Filtrele" });
    const field = await within(panel).findByLabelText("1. alan");
    expect(within(field).getByRole("option", { name: "Sektör (Firmalar)" })).toBeTruthy();
    const industry: Criteria = {
      field: "Account_Name>Accounts.Industry",
      comparator: "is_empty",
      value: null,
    };
    expect(await actions.refresh(id, industry)).toMatchObject({ ok: true, value: { rowCount: 1 } });
    expect(await actions.refresh(id, { ...industry, comparator: "is_not_empty" })).toMatchObject({
      ok: true,
      value: { rowCount: 0 },
    });
    // Deals by stage and type.
    const all = await actions.refresh("sample-report-23");
    const some = await actions.refresh("sample-report-23", {
      field: "Stage",
      comparator: "equal",
      value: "Qualification",
    });
    if (!all.ok || !some.ok) throw new Error("Not readable");
    const group = all.value.groups.find((node) => node.key === "Qualification");
    expect(some.value.rowCount).toBe(group?.count);
  });

  it("refuses what does not fit and never answers about hidden records or fields", async () => {
    await deal("a", 10, "Qualification");
    await deal("theirs", 20, "Qualification", { Owner: "member" });
    const id = await save();
    const stage: Criteria = { field: "Stage", comparator: "equal", value: "Qualification" };
    const invalid = { ok: false, error: { code: "validation" } };
    expect(await actions.refresh(id, { ...stage, field: "Nothing" })).toEqual(invalid);
    expect(await actions.refresh(id, { groupOperator: "or", group: Array(6).fill(stage) })).toEqual(
      invalid,
    );
    expect(await actions.refresh(id, stage)).toMatchObject({ ok: true, value: { rowCount: 2 } });
    backend().signInAs("member");
    expect(await actions.refresh(id, stage)).toMatchObject({ ok: true, value: { totals: [20] } });
    backend().hiddenFields.add("Deals.Stage");
    const hidden = await actions.refresh(id, stage);
    expect(hidden).toMatchObject({ ok: true, value: { rowCount: 0 } });
    const fields = await actions.fields(id);
    expect(fields.ok && fields.value.fields.some((field) => field.apiName === "Stage")).toBe(false);
    backend().hiddenModules.add("Deals");
    expect(await actions.fields(id)).toEqual({ ok: false, error: { code: "forbidden" } });
  });
});

describe("chart of a report", () => {
  const byStage: ReportChart = {
    type: "column",
    measure: { function: "sum", field: "Amount" },
    grouping: { field: "Stage", direction: "asc" },
    order: "group",
    limit: null,
  };
  const card = () => screen.getByRole("region", { name: "Chart" });
  const elements = (root: HTMLElement) =>
    within(root)
      .getAllByRole("img")
      .map((element) => element.getAttribute("aria-label"));
  async function read(id: string, filter?: Criteria) {
    const result = await actions.refresh(id, filter);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  }

  it("is created with a live preview, equals the subtotals, follows the filter and is deleted", async () => {
    await deal("a", 0.1, "Qualification");
    await deal("b", 0.2, "Qualification");
    await deal("c", 4000, "Closed Won");
    const id = await save();
    let user = await open(id);
    await user.click(screen.getByRole("button", { name: "Create Chart" }));
    const dialog = await screen.findByRole("dialog", { name: "Create Chart" });
    // It starts from the grouping and summary of the report.
    const preview = within(dialog).getByRole("region", { name: "Chart preview" });
    await waitFor(() => expect(elements(preview)).toHaveLength(2), { timeout: 3000 });
    await user.selectOptions(within(dialog).getByLabelText("Chart type"), "Bar chart");
    await user.selectOptions(within(dialog).getByLabelText("Order"), "Highest value first");
    await user.click(within(dialog).getByRole("button", { name: "Save Chart" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const shown = elements(card());
    expect(shown[0]).toMatch(/^Closed Won: .*4\.000,00/);
    expect(shown[1]).toMatch(/^Qualification: .*0,30/);

    // Everybody who opens the report finds it.
    user = await open(id);
    expect(elements(card())).toEqual(shown);
    const result = await read(id);
    const points = result.chart?.drawing?.points.map((point) => [point.key, point.amount]);
    expect(new Map(points as never)).toEqual(
      new Map(result.groups.map((group) => [group.key, group.aggregates[0]])),
    );
    expect(result.chart?.drawing?.amount).toBe(result.totals[0]);
    const won = await read(id, { field: "Stage", comparator: "equal", value: "Closed Won" });
    expect(won.chart?.drawing?.points).toMatchObject([{ key: "Closed Won", amount: 4000 }]);
    // A file has rows only.
    expect(await actions.export(id)).toMatchObject({ ok: true, value: { chart: null } });

    await user.click(within(card()).getByRole("button", { name: "Delete Chart" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Delete Chart" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Chart" })).toBeNull());
    expect((await read(id)).chart).toBeNull();
  });

  it("shows each person their own numbers and never a hidden field", async () => {
    await deal("mine", 5, "Qualification", { Owner: "member" });
    await deal("theirs", 70, "Closed Won");
    const id = await save();
    expect(await actions.saveChart(id, byStage)).toEqual({ ok: true, value: null });
    backend().privateModules.add("Deals");
    backend().signInAs("member");
    expect((await read(id)).chart?.drawing?.points).toMatchObject([
      { key: "Qualification", count: 1, amount: 5 },
    ]);
    // Not their report: no button, and the server refuses too.
    await open(id, "tr");
    expect(screen.getByRole("region", { name: "Grafik" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Grafiği Düzenle" })).toBeNull();
    const forbidden = { ok: false, error: { code: "forbidden" } };
    expect(await actions.saveChart(id, null)).toEqual(forbidden);
    expect(await actions.saveChart("sample-report-23", byStage)).toEqual(forbidden);
    // The report itself does not use the field, so only the chart is affected.
    const other = await save({
      name: "Mine",
      columns: ["Deal_Name"],
      grouping: [],
      aggregates: [],
    });
    expect(await actions.saveChart(other, byStage)).toEqual({ ok: true, value: null });
    backend().hiddenFields.add("Deals.Amount");
    const hidden = await read(other);
    expect(hidden).toMatchObject({ rowCount: 1, notes: [], chart: { drawing: null } });
    await open(other);
    expect(within(card()).getByRole("alert").textContent).toContain("a field you may not see");
    expect(await actions.saveChart(other, byStage)).toEqual(forbidden);
  });

  it("works on ready-made reports, comes along with a copy and refuses what does not fit", async () => {
    const id = "sample-report-23";
    expect(await actions.saveChart(id, byStage)).toEqual({ ok: true, value: null });
    const original = await read(id);
    expect(original.chart?.drawing?.points.map((point) => point.count)).toEqual(
      original.groups.map((group) => group.count),
    );
    const copy = await actions.clone(id, "Copy");
    if (!copy.ok) throw new Error(copy.error.code);
    expect((await read(copy.value.id)).chart).toEqual(original.chart);
    const invalid = { ok: false, error: { code: "validation" } };
    for (const wrong of [
      { ...byStage, measure: { function: "sum", field: "Deal_Name" } },
      { ...byStage, grouping: { field: "Created_Time", direction: "asc" } },
      {} as ReportChart,
    ] as ReportChart[]) {
      expect(await actions.saveChart(id, wrong)).toEqual(invalid);
      expect(await actions.previewChart(id, wrong)).toEqual(invalid);
    }
  });

  it("groups by a field of a related module and says when an amount counts more than once", async () => {
    await deal("a", 10, "Qualification");
    const id = await save({
      module: "Accounts",
      columns: ["Account_Name"],
      criteria: { field: "Account_Name", comparator: "starts_with", value: "RT " },
      grouping: [],
      aggregates: [],
      related: [{ type: "child", module: "Deals", link: "Account_Name", include: "all" }],
    });
    const chart: ReportChart = {
      ...byStage,
      measure: { function: "sum", field: "Deals<Account_Name.Amount" },
      grouping: { field: "Deals<Account_Name.Stage", direction: "asc" },
    };
    expect(await actions.saveChart(id, chart)).toEqual({ ok: true, value: null });
    await open(id);
    expect(within(card()).getByRole("heading").textContent).toBe(
      "Sum of Amount (Deals) by Stage (Deals)",
    );
    expect(elements(card())).toEqual([expect.stringMatching(/^Qualification: .*10,00/)]);
  });
});

describe("menu of a report", () => {
  const entries = () => screen.getAllByRole("menuitem").map((entry) => entry.textContent);

  it("offers what this person may do and is plain about mail that cannot be sent", async () => {
    const id = await save();
    let user = await open(id);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(entries()).toEqual([
      "Edit",
      "Clone",
      "Excel, as shown",
      "CSV, as shown",
      "Excel, details only",
      "CSV, details only",
      "Send Email",
      "Schedule",
      "Delete",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Send Email" }));
    expect((await screen.findByText(/No mail account is connected/)).textContent).toContain(
      "nothing was sent",
    );
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("menuitem", { name: "Clone" }));
    await waitFor(() => expect(assign).toHaveBeenCalledOnce());

    // Somebody else's report can be copied and exported, not changed.
    backend().signInAs("member");
    user = await open(id, "tr");
    await user.click(screen.getByRole("button", { name: "Düzenle" }));
    expect(entries()).toContain("E-posta Gönder");
    expect(entries()).not.toContain("Sil");
    expect(entries()).not.toContain("Düzenle");
    backend().feature.manage = false;
    backend().feature.export = false;
    await open(id);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("joined report builder", () => {
  it("filters candidates, reorders them by keyboard, and edits parts and the shared group", async () => {
    const firstId = await save({ name: "First pipeline" });
    const secondId = await save({ name: "Second pipeline" });
    const thirdId = await save({ name: "Third pipeline" });
    await save({
      name: "Accounts report",
      module: "Accounts",
      columns: ["Account_Name"],
      criteria: null,
      grouping: [],
      aggregates: [],
    });
    const first = await storedInput(backend().context(), firstId);
    if (!first) throw new Error("Report missing");
    const actions = reportBuilderActions("org");
    const saved = vi.fn();
    render(
      <LanguageProvider language="en">
        <ReportBuilder
          module="Deals"
          initial={{ ...first.input, id: firstId, revision: first.revision }}
          folders={["Deal reports"]}
          actions={actions}
          onSaved={saved}
          onCancel={() => undefined}
        />
      </LanguageProvider>,
    );
    const user = userEvent.setup();
    const entry = screen.getByRole("button", { name: "Joined Report" });
    await user.click(await screen.findByRole("button", { name: "Edit Columns" }));
    expect(entry).toHaveProperty("disabled", true);
    await user.click(
      within(screen.getByRole("region", { name: "Columns" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    await user.click(entry);

    const create = within(screen.getByRole("dialog", { name: "Create Joined Report" }));
    const select = create.getByRole("combobox", { name: "Report 2" });
    const done = create.getByRole("button", { name: "Done" });
    expect(done).toHaveProperty("disabled", true);
    await create.findByRole("option", { name: "Second pipeline" });
    expect(create.queryByRole("option", { name: "First pipeline" })).toBeNull();
    expect(create.queryByRole("option", { name: "Accounts report" })).toBeNull();
    await user.selectOptions(select, secondId);
    await user.click(create.getByRole("button", { name: "Add Report" }));
    const third = create.getByRole("combobox", { name: "Report 3" });
    expect(within(third).queryByRole("option", { name: "Second pipeline" })).toBeNull();
    await user.selectOptions(third, thirdId);
    const handle = create.getByRole("button", { name: "Move Report 3" });
    handle.focus();
    await user.keyboard("{ArrowUp}");
    expect(create.getByRole("combobox", { name: "Report 2" })).toHaveProperty("value", thirdId);
    await user.click(done);

    expect(screen.getByRole("heading", { name: "Untitled Joined Report" })).toBeTruthy();
    expect(
      screen.getByText("Deal Name", { selector: "section[aria-label='Row Groups'] span" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Joined Report" }));
    const edit = within(screen.getByRole("dialog", { name: "Edit Joined Report" }));
    expect(edit.getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
    expect(edit.getAllByRole("button", { name: "Change" })).toHaveLength(3);
    await user.click(edit.getByRole("button", { name: "Remove Report 3" }));
    await user.click(edit.getByRole("button", { name: "Done" }));

    await user.click(screen.getByRole("button", { name: "Rename Report 2" }));
    const rename = within(screen.getByRole("dialog", { name: "Rename Report 2" }));
    await user.clear(rename.getByRole("textbox", { name: "Report Name" }));
    await user.type(rename.getByRole("textbox", { name: "Report Name" }), "Local title");
    await user.click(rename.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Report 2 / Local title" }));
    const second = within(
      screen
        .getByRole("button", { name: "Report 2 / Local title" })
        .closest("section") as HTMLElement,
    );
    await user.click(await second.findByRole("tab", { name: "Filters" }));
    await user.click(second.getByRole("button", { name: "Edit Filters" }));
    const filter = within(screen.getByRole("dialog", { name: "Add Filter" }));
    expect(filter.queryByText("Quick View Filter")).toBeNull();
    await user.click(filter.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Edit Row Groups" }));
    expect(screen.queryByRole("button", { name: "New Category Column" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Stage" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(
      screen.getByText("Stage", { selector: "section[aria-label='Row Groups'] span" }),
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: "REPORT 2 - LOCAL TITLE" })).toBeTruthy(),
    );

    await user.click(screen.getByRole("button", { name: "Save" }));
    const saveDialog = within(screen.getByRole("dialog", { name: "Save Report" }));
    await user.clear(saveDialog.getByRole("textbox", { name: "Report Name" }));
    await user.type(saveDialog.getByRole("textbox", { name: "Report Name" }), "Combined pipelines");
    await user.click(saveDialog.getByRole("button", { name: /^Folder/ }));
    await user.click(screen.getByRole("option", { name: "Deal reports" }));
    await user.click(saveDialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const id = saved.mock.calls[0]?.[0].id;
    const reopened = await storedInput(backend().context(), id);
    expect(reopened?.input.joined?.map(({ name, sourceId }) => [name, sourceId])).toEqual([
      ["First pipeline", firstId],
      ["Local title", thirdId],
    ]);
    expect(reopened?.input.grouping).toEqual([{ field: "Stage", direction: "asc" }]);
    expect((await storedInput(backend().context(), thirdId))?.input.name).toBe("Third pipeline");
    const candidates = await actions.joinedSources?.("Deals");
    expect(candidates?.ok && candidates.value.map(({ id }) => id).sort()).toEqual(
      [firstId, secondId, thirdId].sort(),
    );
  });

  it("offers no joined entry to a person who cannot create reports", async () => {
    const id = await save();
    const initial = await storedInput(backend().context(), id);
    if (!initial) throw new Error("Report missing");
    backend().feature.manage = false;
    backend().signInAs("member");
    const permissions = toClientPermissions(await backend().snapshot(), ["Deals"]);
    const actions = reportBuilderActions("org");
    render(
      <LanguageProvider language="en">
        <PermissionsProvider permissions={permissions}>
          <ReportBuilder
            module="Deals"
            initial={{ ...initial.input, id, revision: initial.revision }}
            actions={actions}
            onSaved={() => undefined}
            onCancel={() => undefined}
          />
        </PermissionsProvider>
      </LanguageProvider>,
    );
    expect(screen.queryByRole("button", { name: "Joined Report" })).toBeNull();
    expect(await actions.joinedSources?.("Deals")).toMatchObject({ error: { code: "forbidden" } });
  });

  it("keeps hidden source criteria in the snapshot without exposing its values", async () => {
    vi.stubEnv("APP_SECRET", "a fixture secret for the joined report filter");
    vi.stubEnv("APP_URL", "https://crm.example.test");
    vi.stubEnv("DATABASE_URL", "postgres://test.invalid/fixture");
    try {
      const id = await save({
        name: "Filtered report",
        criteria: { field: "Amount", comparator: "equal", value: 990001 },
      });
      const actions = reportBuilderActions("org");
      backend().hiddenFields.add("Deals.Amount");
      backend().signInAs("member");
      const picked = await actions.joinedSource?.("Deals", id);
      if (!picked?.ok) throw new Error("Source missing");
      expect(picked.value.criteria).toBeNull();
      expect(picked.value.sealedCriteria).toBeTruthy();
      expect(JSON.stringify(picked.value)).not.toContain("990001");
      const { sealedCriteria: _, sourceId: __, ...visible } = picked.value;
      const visiblePart = { ...visible, name: "Visible", columns: ["Deal_Name"], aggregates: [] };
      const input: ReportInput = {
        name: "Combined",
        module: "Deals",
        folder: "",
        description: "",
        columns: [],
        aggregates: [],
        criteria: null,
        sort: null,
        grouping: [{ field: "Deal_Name", direction: "asc" }],
        joined: [{ ...picked.value, columns: ["Deal_Name"], aggregates: [] }, visiblePart],
      };
      const result = await actions.save(input, { idempotencyKey: crypto.randomUUID() });
      if (!result.ok) throw new Error(result.error.code);
      const reopened = await storedInput(backend().context(), result.value.id);
      expect(reopened?.input.joined?.[0]?.criteria).toMatchObject({
        field: "Amount",
        value: 990001,
      });
      expect(reopened?.input.joined?.[0]?.sealedCriteria).toBeUndefined();
      const run = await actions.run(input);
      expect(run.ok && run.value.notes).toContain("hiddenFilter");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
