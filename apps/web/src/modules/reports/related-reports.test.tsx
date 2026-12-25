import { addTestFields } from "@crm/core/customization/test-fields";
import type { ReportInput, ReportRelation } from "@crm/core/definitions";
import { categoryPath } from "@crm/core/definitions/report-categories";
import { recordCountPath, relationKey } from "@crm/core/definitions/report-relations";
import type { RecordInput } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportRecordsPage from "@/app/crm/[orgSlug]/tab/Reports/[reportId]/records/page";
import { PageTitleContext } from "@/components/shell/page-title";
import { LanguageProvider } from "@/i18n/client-provider";
import { listComponentRecords, runComponents } from "@/lib/dashboards/dashboards";
import { reportBuilderActions, reportItemActions } from "@/lib/definitions/bound-actions";
import {
  editableReportInput,
  listReportItems,
  runStoredReport,
  storedInput,
} from "@/lib/definitions/reports";
import { RecordsScreen } from "@/modules/analytics/records-screen";
import type { ReportResult } from "./port";
import { ReportEditScreen } from "./report-edit-screen";
import { ReportResultScreen } from "./report-result-screen";
import { ReportTable } from "./report-table";
import { createReportBackend, type ReportBackend } from "./test-backend";

// Only storage and sign-in are replaced; see `test-backend.ts`.
const holder = vi.hoisted(() => ({ backend: null as unknown }));
const backend = () => holder.backend as ReportBackend;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/i18n/request", async () => {
  const { translator } = await import("@/i18n/catalogs");
  return { getUiTranslations: async () => translator("tr") };
});
vi.mock("@/lib/session", () => ({ requireOrgContext: async () => backend().context() }));
vi.mock("@/lib/records", () => ({ getRecordService: () => backend().records() }));
vi.mock("@/lib/format-settings", () => ({
  loadOrganizationFormat: async () => ({ timeZone: "Europe/Istanbul" }),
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
});

const actions = reportBuilderActions("org");
const items = reportItemActions("org");
const ref = (module: string, id: string) => ({ module, id });
async function create(module: string, input: RecordInput): Promise<string> {
  return (await backend().records().create(module, input)).id;
}
const account = (name: string, input: RecordInput = {}) =>
  create("Accounts", { Account_Name: `RT ${name}`, ...input });
const deal = (name: string, accountId: string, Amount: number, input: RecordInput = {}) =>
  create("Deals", {
    Deal_Name: `RT ${name}`,
    Account_Name: ref("Accounts", accountId),
    Amount,
    Stage: "Qualification",
    Closing_Date: "2026-03-01",
    ...input,
  });
const toAccount: ReportRelation = {
  type: "parent",
  module: "Accounts",
  link: "Account_Name",
  include: "all",
};
const deals: ReportRelation = { ...toAccount, type: "child", module: "Deals" };
const contacts: ReportRelation = { ...deals, module: "Contacts" };
const ACC = "Account_Name>Accounts";
const DEALS = "Deals<Account_Name";
const base: ReportInput = {
  name: "Related",
  description: "",
  module: "Accounts",
  columns: ["Account_Name", `${DEALS}.Deal_Name`, `${DEALS}.Amount`],
  criteria: { field: "Account_Name", comparator: "starts_with", value: "RT " },
  grouping: [],
  aggregates: [],
  sort: { field: "Account_Name", direction: "asc" },
  folder: "",
  related: [deals],
};
async function run(input: Partial<ReportInput> = {}): Promise<ReportResult> {
  const result = await actions.run({ ...base, ...input });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}
const values = (result: ReportResult) => result.rows.map((row) => row.values);
const outline = (result: ReportResult) =>
  result.groups.map((group) => [group.key, group.count, group.aggregates]);
async function save(input: Partial<ReportInput> = {}) {
  const result = await actions.save({ ...base, ...input }, { idempotencyKey: crypto.randomUUID() });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

it("reopens a saved quick view and intersects it with advanced criteria in refresh and export", async () => {
  await account("Keep one");
  await account("Keep two");
  await account("Outside one");
  const service = backend().records();
  const { id: viewId } = await service.createView("Accounts", {
    name: "Kept accounts",
    columns: ["Account_Name"],
    criteria: { field: "Account_Name", comparator: "starts_with", value: "RT Keep" },
    sort: null,
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const definition = await save({
    columns: ["Account_Name"],
    related: [],
    criteria: { field: "Account_Name", comparator: "ends_with", value: "one" },
  });
  render(
    <LanguageProvider language="en">
      <ReportEditScreen orgSlug="org" definition={definition} folders={[]} actions={actions} />
    </LanguageProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Filters" }));
  await user.click(screen.getByRole("button", { name: "Edit Filters" }));
  const filters = within(await screen.findByRole("dialog", { name: "Add Filter" }));
  expect(filters.getByText("Advanced Filter")).toBeTruthy();
  await user.selectOptions(filters.getByRole("combobox", { name: "Quick View Filter" }), viewId);
  await user.click(filters.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Quick View Filter.*Kept accounts/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(assign).toHaveBeenCalled());
  const { id } = definition;
  expect(await items.refresh(id)).toMatchObject({
    ok: true,
    value: { rowCount: 1, rows: [{ values: ["RT Keep one"] }] },
  });
  expect(await items.export(id)).toMatchObject({ ok: true, value: { rowCount: 1 } });
  backend().signInAs("member");
  expect(await items.refresh(id)).toMatchObject({
    ok: true,
    value: { rows: [], notes: ["quickViewUnavailable"] },
  });
  backend().signInAs("admin");
  await service.deleteView("Accounts", viewId);
  expect(await items.export(id)).toMatchObject({
    ok: true,
    value: { rows: [], notes: ["quickViewUnavailable"] },
  });
});

it("traverses a child's parent and child, limits depth and counts primary records once", async () => {
  const first = await account("A", { Employees: 10 });
  const second = await account("B", { Employees: 20 });
  const contact = await create("Contacts", {
    Last_Name: "Contact",
    Account_Name: ref("Accounts", first),
  });
  const one = await deal("first", first, 5, { Contact_Name: ref("Contacts", contact) });
  await deal("second", second, 10);
  for (const title of ["One", "Two"]) {
    await create("Notes", { Note_Title: title, Note_Content: title, Parent_Id: ref("Deals", one) });
  }
  const parent: ReportRelation = {
    from: DEALS,
    module: "Contacts",
    type: "parent",
    link: "Contact_Name",
    include: "all",
  };
  const child: ReportRelation = {
    from: DEALS,
    module: "Notes",
    type: "child",
    link: "Parent_Id",
    include: "all",
  };
  const aggregates = [
    { field: "Employees", function: "sum" },
    { field: "Employees", function: "average" },
  ] as const;
  const columns = [
    "Account_Name",
    `${relationKey(parent)}.Last_Name`,
    `${relationKey(child)}.Note_Title`,
  ];
  const definition = await save({ columns, related: [deals, parent, child], aggregates });
  const result = await runStoredReport(backend().context(), definition.id);
  expect(result).toMatchObject({ primaryCount: 2, rowCount: 3, totals: [30, 15] });
  expect(result?.rows.map(({ values }) => values)).toEqual(
    expect.arrayContaining([
      ["RT A", "Contact", "One"],
      ["RT A", "Contact", "Two"],
      ["RT B", null, null],
    ]),
  );
  const mustHaveNote = { ...child, include: "matching" } as const;
  expect(await run({ columns, related: [deals, parent, mustHaveNote], aggregates })).toMatchObject({
    primaryCount: 2,
    rowCount: 3,
    totals: [30, 15],
  });
  expect(
    await run({
      columns,
      related: [{ ...deals, include: "matching" }, parent, mustHaveNote],
      aggregates,
    }),
  ).toMatchObject({ primaryCount: 1, rowCount: 2, totals: [10, 10] });
  const self: ReportRelation = {
    ...child,
    module: "Accounts",
    link: "Parent_Account",
    from: undefined,
  };
  const secondLevel = { ...self, from: relationKey(self) };
  const thirdLevel = { ...self, from: relationKey(secondLevel) };
  const overDepth = { ...self, from: relationKey(thirdLevel) };
  const deep = { ...base, columns: ["Account_Name"], related: [self, secondLevel, thirdLevel] };
  expect(await actions.run(deep)).toMatchObject({ ok: true });
  expect(await actions.run({ ...deep, related: [...deep.related, overDepth] })).toEqual({
    ok: false,
    error: { code: "validation" },
  });
  backend().hiddenFields.add("Deals.Contact_Name");
  backend().signInAs("member");
  expect(await items.refresh(definition.id)).toMatchObject({
    ok: true,
    value: { rows: [], notes: ["hiddenFilter"] },
  });
});

it("links a saved calendar-quarter chart to the matching detail rows of a matrix report", async () => {
  const accountId = await account("Quarter");
  await deal("March", accountId, 10);
  await deal("April", accountId, 20, { Closing_Date: "2026-04-01" });
  const grouping = {
    field: `${DEALS}.Closing_Date`,
    unit: "calendar_quarter",
    direction: "asc",
  } as const;
  const { id } = await save({ grouping: [{ ...grouping, axis: "column" }] });
  expect(
    await items.saveChart(id, {
      type: "table",
      grouping,
      measure: { function: "count" },
      order: "group",
      limit: null,
    }),
  ).toEqual({ ok: true, value: null });
  const ctx = backend().context();
  const result = await runStoredReport(ctx, id);
  const item = (await listReportItems(ctx)).find((row) => row.id === id);
  if (!result || !item) throw new Error("Report missing");
  render(
    <LanguageProvider language="en">
      <ReportResultScreen
        orgSlug="org"
        initialResult={result}
        item={item}
        canExport
        actions={items}
      />
    </LanguageProvider>,
  );
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(
    `/crm/org/tab/Reports/${id}/records?quarter=2026-04-01`,
  );
  const drill = await runStoredReport(ctx, id, { chartGroup: { key: "2026-04-01" } });
  expect(drill).toMatchObject({
    rowCount: 1,
    grouping: [],
    rows: [{ values: ["RT Quarter", "RT April", 20] }],
  });
  expect(drill?.matrix).toBeUndefined();
});

it("shows the distinct primary record count on dashboard drill-down", async () => {
  const accountId = await account("Drill");
  const dealId = await deal("Related", accountId, 10);
  for (const Note_Content of ["First detail", "Second detail"])
    await create("Notes", { Note_Content, Parent_Id: ref("Deals", dealId) });
  const notes: ReportRelation = {
    type: "child",
    module: "Notes",
    link: "Parent_Id",
    include: "all",
    from: DEALS,
  };
  const { id } = await save({ related: [deals, notes] });
  const component: DashboardComponent = {
    id: "c",
    type: "column",
    title: "Primary records",
    reportId: id,
    module: "Accounts",
    criteria: null,
    measure: { function: "count" },
    dateField: "Created_Time",
    grouping: { field: "Account_Name", direction: "asc" },
    order: "group",
    limit: null,
    period: null,
    compare: false,
    target: null,
    rows: [],
    width: 6,
    height: 3,
  };
  const found = await listComponentRecords(
    backend().context(),
    {
      id: "d",
      revision: 1,
      name: "Dashboard",
      description: "",
      folder: "",
      access: "everyone",
      sharedUsers: [],
      sharedRoles: [],
      period: null,
      components: [component],
    },
    { component: "c", group: "RT Drill" },
  );
  if (!found) throw new Error("Drill-down was not returned");
  expect(found.result).toMatchObject({ rowCount: 2, primaryCount: 1 });
  render(
    <LanguageProvider language="en">
      <RecordsScreen
        orgSlug="org"
        dashboardId="d"
        component={found.component}
        result={found.result}
      />
    </LanguageProvider>,
  );
  expect(screen.getByText("Records: 1")).toBeTruthy();
  expect(screen.getByText("Grand Total (1)")).toBeTruthy();
  const cut = await runStoredReport(backend().context(), id, { limit: 1 });
  if (!cut) throw new Error("Report missing");
  cleanup();
  render(
    <LanguageProvider language="en">
      <ReportTable result={cut} details />
    </LanguageProvider>,
  );
  expect(
    screen.getByText("Detail rows are limited (1 shown). Report record count (2)."),
  ).toBeTruthy();
});

it("localizes the ready-made report's heading and page title on quarter drill-down", async () => {
  const reportId = "sample-report-78";
  expect(
    await items.saveChart(reportId, {
      type: "column",
      grouping: { field: "Closing_Date", direction: "asc", unit: "calendar_quarter" },
      measure: { function: "count" },
      order: "group",
      limit: null,
    }),
  ).toEqual({ ok: true, value: null });
  const page = await ReportRecordsPage({
    params: Promise.resolve({ orgSlug: "org", reportId }),
    searchParams: Promise.resolve({ quarter: "2026-01-01" }),
  });
  const setTitle = vi.fn();
  render(
    <LanguageProvider language="tr">
      <PageTitleContext.Provider value={setTitle}>{page}</PageTitleContext.Provider>
    </LanguageProvider>,
  );
  const title = "Kayıp Satış Fırsatları";
  expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
  expect(setTitle).toHaveBeenCalledWith(title);
});

it("shows the report's unique count and sum for the selected quarter in the drill-down footer", async () => {
  const first = await account("First");
  const second = await account("Second");
  await deal("Previous quarter", second, 100);
  await deal("April one", first, 10, { Closing_Date: "2026-04-01" });
  await deal("April two", first, 20, { Closing_Date: "2026-04-01" });
  const grouping = { field: "Closing_Date", unit: "calendar_quarter", direction: "asc" } as const;
  const { id } = await save({
    module: "Deals",
    columns: ["Deal_Name", "Amount"],
    related: [],
    sort: null,
    grouping: [{ ...grouping, axis: "column" }],
    criteria: { field: "Deal_Name", comparator: "starts_with", value: "RT " },
    aggregates: [
      { field: "Amount", function: "sum" },
      { field: "Account_Name", function: "unique" },
    ],
  });
  expect(
    await items.saveChart(id, {
      type: "column",
      grouping,
      measure: { function: "count" },
      order: "group",
      limit: null,
    }),
  ).toEqual({ ok: true, value: null });
  const page = await ReportRecordsPage({
    params: Promise.resolve({ orgSlug: "org", reportId: id }),
    searchParams: Promise.resolve({ quarter: "2026-04-01" }),
  });
  const { container } = render(
    <LanguageProvider language="tr">
      <PageTitleContext.Provider value={vi.fn()}>{page}</PageTitleContext.Provider>
    </LanguageProvider>,
  );
  const footer = container.querySelector("tfoot");
  if (!footer) throw new Error("Report footer is missing");
  expect(
    within(footer).getByRole("cell", { name: /^Benzersiz Firma Adı sayısı:\s*1$/ }),
  ).toBeTruthy();
  expect(within(footer).getByRole("cell", { name: /^Toplam:.*\b30\b/ })).toBeTruthy();
});

describe("rows of a subform", () => {
  const WORK = "Accounts<Work";
  const work: ReportRelation = { ...deals, type: "subform", module: "Accounts", link: "Work" };
  const setup = async () => {
    await addTestFields(backend().context(), "Accounts", [
      {
        ...{ apiName: "Work", label: "Work", dataType: "subform", acceptsJsonArray: true },
        ...{ required: false, readOnly: false, unique: false, massUpdate: false },
        views: { view: true, create: true, edit: true, quickCreate: true },
        subform: {
          ...{ type: "standard", maxRows: 10, reorder: true },
          columns: [
            { apiName: "Task", label: "Task", dataType: "text" },
            { apiName: "Cost", label: "Cost", dataType: "currency" },
          ],
        },
      },
    ]);
    await account("One", {
      Work: [
        { Task: "a", Cost: 5 },
        { Task: "b", Cost: 7 },
      ],
    });
    await account("Two");
  };
  const input: Partial<ReportInput> = {
    columns: ["Account_Name", `${WORK}.Task`, `${WORK}.Cost`],
    aggregates: [{ field: `${WORK}.Cost`, function: "sum" }],
    related: [work],
  };

  it("stand under their record, are filtered and are added up", async () => {
    await setup();
    const loaded = await actions.fields("Accounts");
    const relations = loaded.ok ? loaded.value.relations : [];
    expect(relations.filter(({ type }) => type === "subform")).toMatchObject([
      { module: "Accounts", link: "Work" },
    ]);
    const all = await run(input);
    expect(values(all)).toEqual([
      ["RT One", "a", 5],
      ["RT One", "b", 7],
      ["RT Two", null, null],
    ]);
    expect(all.totals).toEqual([12]);
    const some = await run({
      ...input,
      related: [{ ...work, include: "matching" }],
      criteria: { field: `${WORK}.Task`, comparator: "equal", value: "b" },
    });
    expect(values(some)).toEqual([["RT One", "b", 7]]);
    await save(input);
  });

  it("are closed to somebody who may not see the subform", async () => {
    await setup();
    const id = (await save(input)).id;
    backend().hiddenFields.add("Accounts.Work");
    backend().signInAs("member");
    const seen = await runStoredReport(backend().context(), id);
    expect(seen?.rows).toEqual([]);
    expect(seen?.notes).toContain("hiddenFilter");
    expect(await actions.save({ ...base, ...input }, { idempotencyKey: "k" })).toMatchObject({
      ok: false,
    });
  });
});

describe("rows over related modules", () => {
  it("lists every child on its own row and keeps or drops records without one", async () => {
    const one = await account("One");
    await account("Two");
    await deal("a", one, 10);
    await deal("b", one, 20);
    const sort = { field: `${DEALS}.Amount`, direction: "desc" as const };
    const all = await run({ sort });
    expect(values(all)).toEqual([
      ["RT One", "RT b", 20],
      ["RT One", "RT a", 10],
      ["RT Two", null, null],
    ]);
    expect(all.rowCount).toBe(3);
    const matching = await run({ sort, related: [{ ...deals, include: "matching" }] });
    expect(values(matching)).toEqual(values(all).slice(0, 2));
  });

  it("adds each record once when joins repeat parent and child amounts", async () => {
    const one = await account("One", { Annual_Revenue: 1000 });
    await account("Two", { Annual_Revenue: 5 });
    await deal("a", one, 0.1);
    await deal("b", one, 0.2);
    const own = await run({ aggregates: [{ field: `${DEALS}.Amount`, function: "sum" }] });
    expect(own.totals).toEqual([0.3]);
    expect(own.notes).toEqual([]);
    const repeated = await run({ aggregates: [{ field: "Annual_Revenue", function: "sum" }] });
    expect(repeated.totals).toEqual([1005]);
    expect(repeated.notes).toEqual(["repeated"]);
    // The highest value is the same however many rows hold it.
    const highest = await run({ aggregates: [{ field: "Annual_Revenue", function: "max" }] });
    expect(highest).toMatchObject({ totals: [1000], notes: [] });
    // Two children of one record multiply, which repeats the amounts of both.
    await create("Contacts", { Last_Name: "C1", Account_Name: ref("Accounts", one) });
    await create("Contacts", { Last_Name: "C2", Account_Name: ref("Accounts", one) });
    const both = await run({
      related: [deals, contacts],
      aggregates: [{ field: `${DEALS}.Amount`, function: "sum" }],
    });
    expect(both).toMatchObject({ rowCount: 5, totals: [0.3], notes: ["repeated"] });
  });

  it("groups, filters and sorts by the fields of a parent, with an OR over both modules", async () => {
    const media = await account("Media", { Industry: "Technology", Rating: "Active" });
    const bank = await account("Bank", { Industry: "Government/Military" });
    await deal("a", media, 10);
    await deal("b", media, 30);
    await deal("c", bank, 500);
    const report: Partial<ReportInput> = {
      module: "Deals",
      columns: ["Deal_Name", `${ACC}.Industry`],
      criteria: { field: "Deal_Name", comparator: "starts_with", value: "RT " },
      related: [toAccount],
      grouping: [{ field: `${ACC}.Account_Name`, direction: "desc" }],
      aggregates: [{ field: "Amount", function: "sum" }],
      sort: { field: "Amount", direction: "desc" },
    };
    const result = await run(report);
    expect(outline(result)).toEqual([
      ["RT Media", 2, [40]],
      ["RT Bank", 1, [500]],
    ]);
    expect(values(result).map(([name]) => name)).toEqual(["RT b", "RT a", "RT c"]);
    const either = await run({
      ...report,
      criteria: {
        groupOperator: "and",
        group: [
          { field: "Deal_Name", comparator: "starts_with", value: "RT " },
          {
            groupOperator: "or",
            group: [
              { field: "Amount", comparator: "greater_than", value: 100 },
              { field: `${ACC}.Industry`, comparator: "equal", value: "Technology" },
            ],
          },
        ],
      },
    });
    expect(either.rowCount).toBe(3);
    const banking = {
      field: `${ACC}.Industry`,
      comparator: "equal" as const,
      value: "Government/Military",
    };
    expect(await run({ ...report, criteria: banking })).toMatchObject({ totals: [500] });
  });

  it("finds records without a related one, and compares days in the organization's zone", async () => {
    const one = await account("One");
    const two = await account("Two");
    await create("Events", {
      Event_Title: "Late",
      // 1 April, 01:30 in Istanbul.
      Start_DateTime: "2026-03-31T22:30:00Z",
      End_DateTime: "2026-03-31T23:30:00Z",
      Meeting_Venue__s: "In-office",
      What_Id: ref("Accounts", one),
    });
    await create("Events", {
      Event_Title: "Whole day",
      Start_DateTime: "2026-04-01T00:00:00Z",
      End_DateTime: "2026-04-01T00:00:00Z",
      All_day: true,
      Meeting_Venue__s: "In-office",
      What_Id: ref("Accounts", two),
    });
    await account("Three");
    const events: ReportRelation = { ...deals, module: "Events", link: "What_Id" };
    const EVENTS = "Events<What_Id";
    const on = (criterion: Extract<ReportInput["criteria"], { field: string }>) =>
      run({
        columns: ["Account_Name", `${EVENTS}.Start_DateTime`],
        related: [events],
        criteria: {
          groupOperator: "and",
          group: [base.criteria as NonNullable<ReportInput["criteria"]>, criterion],
        },
      });
    const start = `${EVENTS}.Start_DateTime`;
    const april = await on({ field: start, comparator: "equal", value: "2026-04-01" });
    expect(values(april)).toEqual([
      ["RT One", "2026-03-31T22:30:00Z"],
      ["RT Two", "2026-04-01"],
    ]);
    const none = await on({ field: start, comparator: "is_empty", value: null });
    expect(values(none)).toEqual([["RT Three", null]]);
  });

  it("counts the members of each campaign", async () => {
    const campaign = await create("Campaigns", { Type: "Conference", Campaign_Name: "RT Fair" });
    await create("Campaigns", { Type: "Conference", Campaign_Name: "RT Quiet" });
    for (const name of ["L1", "L2", "L3"]) {
      const lead = await create("Leads", { Last_Name: name, Company: "Co" });
      await create("Campaign_Members", {
        Campaign: ref("Campaigns", campaign),
        Lead: ref("Leads", lead),
        Member_Status: name === "L1" ? "Responded" : "Sent",
      });
    }
    const members = await run({
      module: "Campaigns",
      columns: ["Campaign_Members<Campaign.Lead"],
      criteria: { field: "Campaign_Name", comparator: "starts_with", value: "RT " },
      related: [
        { type: "child", module: "Campaign_Members", link: "Campaign", include: "matching" },
      ],
      grouping: [
        { field: "Campaign_Name", direction: "asc" },
        { field: "Campaign_Members<Campaign.Member_Status", direction: "asc" },
      ],
      sort: null,
    });
    expect(outline(members)).toEqual([["RT Fair", 3, []]]);
    expect(members.groups[0]?.groups.map((group) => [group.key, group.count])).toEqual([
      ["Sent", 2],
      ["Responded", 1],
    ]);
  });

  it("shows nothing instead of wrong totals when the rows are too many", async () => {
    const one = await account("One");
    const records = backend().records();
    const many = await records.readAll("Accounts", { fields: ["id"] });
    const child = Array.from({ length: 600 }, (_, index) => ({
      id: String(index),
      fields: { Account_Name: ref("Accounts", one) },
    }));
    const { executeReport } = await import("./record-port");
    const result = await executeReport(
      {
        getModule: (module) => records.getModule(module),
        getHomeCurrency: () => records.getHomeCurrency(),
        readAll: async (module) => (module === "Accounts" ? many : child),
      },
      { ...base, criteria: null, sort: null, related: [deals, contacts] },
    );
    expect(result).toMatchObject({ rowCount: 0, notes: ["tooManyRows"] });
  });
});

describe("a person with limited access", () => {
  /** Accounts and deals of the administrator and of the member. */
  async function mixed() {
    const open = await account("Open", { Owner: "member", Industry: "Government/Military" });
    const secret = await account("Secret", { Owner: "admin", Industry: "Technology" });
    const dealOf = (name: string, id: string, amount: number, Owner: string) =>
      deal(name, id, amount, { Owner });
    await dealOf("mine", open, 1, "member");
    await dealOf("theirs", open, 1000, "admin");
    await dealOf("mine at secret", secret, 7, "member");
    return { open, secret };
  }
  const byAccount: Partial<ReportInput> = {
    module: "Deals",
    columns: ["Deal_Name", "Account_Name", `${ACC}.Account_Name`, `${ACC}.Industry`],
    criteria: { field: "Deal_Name", comparator: "starts_with", value: "RT " },
    related: [toAccount],
    grouping: [{ field: `${ACC}.Industry`, direction: "asc" }],
    aggregates: [{ field: "Amount", function: "sum" }],
    sort: null,
  };

  it("never gets a hidden record, not in rows, groups, totals, filters or exports", async () => {
    await mixed();
    backend().privateModules.add("Accounts").add("Deals");
    const { id } = await save({ aggregates: [{ field: `${DEALS}.Amount`, function: "sum" }] });
    const parents = await save({ ...byAccount, name: "Parents" });
    backend().signInAs("member");
    const children = await items.export(id);
    if (!children.ok) throw new Error(children.error.code);
    expect(values(children.value)).toEqual([["RT Open", "RT mine", 1]]);
    expect(children.value.totals).toEqual([1]);
    const result = await items.refresh(parents.id);
    if (!result.ok) throw new Error(result.error.code);
    // The deal at the secret account is theirs, the account behind it is not.
    expect(outline(result.value)).toEqual([
      ["Government/Military", 1, [1]],
      [null, 1, [7]],
    ]);
    const { rows, groups, totals } = result.value;
    expect(JSON.stringify({ rows, groups, totals })).not.toMatch(/Secret|Technology|1000|theirs/);
    expect(values(result.value)[1]?.slice(2)).toEqual([null, null]);
    const guess = await run({
      ...byAccount,
      criteria: { field: `${ACC}.Industry`, comparator: "equal", value: "Technology" },
    });
    expect(guess.rowCount).toBe(0);
    const only = { ...byAccount, related: [{ ...toAccount, include: "matching" as const }] };
    expect((await run(only)).rowCount).toBe(1);
  });

  it("leaves out members of a campaign whose lead is hidden", async () => {
    const campaign = await create("Campaigns", {
      Type: "Conference",
      Campaign_Name: "RT Fair",
      Owner: "member",
    });
    for (const Owner of ["admin", "member"]) {
      const lead = await create("Leads", { Last_Name: `Of ${Owner}`, Company: "Co", Owner });
      await create("Campaign_Members", {
        Campaign: ref("Campaigns", campaign),
        Lead: ref("Leads", lead),
      });
    }
    backend().privateModules.add("Leads");
    backend().signInAs("member");
    const result = await run({
      module: "Campaigns",
      columns: ["Campaign_Members<Campaign.Lead"],
      criteria: { field: "Campaign_Name", comparator: "starts_with", value: "RT " },
      related: [{ type: "child", module: "Campaign_Members", link: "Campaign", include: "all" }],
      sort: null,
    });
    expect(result.rowCount).toBe(1);
    expect(JSON.stringify(result.rows)).toContain("Of member");
  });

  it("drops a hidden field of a related module and refuses to filter, join or store by it", async () => {
    await mixed();
    const { id } = await save(byAccount);
    backend().hiddenFields.add("Accounts.Industry");
    backend().signInAs("member");
    const result = await items.refresh(id);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toMatchObject({ groups: [], notes: ["hiddenFields"] });
    expect(JSON.stringify(result.value)).not.toMatch(/Industry|Government|Technology/);
    const order = await run({
      ...byAccount,
      columns: ["Deal_Name"],
      grouping: [],
      sort: { field: `${ACC}.Industry`, direction: "asc" },
    });
    expect(order.notes).toEqual(["hiddenFields"]);
    const filtered = await run({
      ...byAccount,
      criteria: { field: `${ACC}.Industry`, comparator: "equal", value: "Government/Military" },
    });
    expect(filtered).toMatchObject({ rowCount: 0, rows: [], totals: [null] });
    expect(filtered.notes).toContain("hiddenFilter");
    const forbidden = { ok: false, error: { code: "forbidden" } };
    const options = { idempotencyKey: "x" };
    expect(await actions.save({ ...base, ...byAccount, name: "Mine" }, options)).toEqual(forbidden);
    expect(await items.clone(id, "Copy")).toMatchObject({ ok: true });
    const visible = { ...byAccount, columns: ["Deal_Name"], grouping: [], name: "Fine" };
    expect((await actions.save({ ...base, ...visible }, options)).ok).toBe(true);
    // The link itself is a field too.
    backend().hiddenFields.clear();
    backend().hiddenFields.add("Deals.Account_Name");
    expect(await run()).toMatchObject({ rowCount: 0, notes: ["hiddenFilter"] });
    expect(await actions.save({ ...base, name: "Link" }, { idempotencyKey: "y" })).toEqual(
      forbidden,
    );
    const offered = await actions.fields("Accounts");
    if (!offered.ok) throw new Error(offered.error.code);
    const keys = offered.value.relations.map(({ module, link }) => `${module} ${link}`);
    expect(keys).toContain("Contacts Account_Name");
    expect(keys).not.toContain("Deals Account_Name");
  });

  it("neither lists, runs, exports, stores nor offers a report over a closed module", async () => {
    await mixed();
    const { id } = await save();
    backend().hiddenModules.add("Deals");
    backend().signInAs("member");
    const forbidden = { ok: false, error: { code: "forbidden" } };
    expect(await actions.run(base)).toEqual(forbidden);
    expect(await items.refresh(id)).toEqual(forbidden);
    expect(await items.export(id)).toEqual(forbidden);
    expect(await items.clone(id, "Copy")).toEqual(forbidden);
    expect(await actions.save({ ...base, name: "x" }, { idempotencyKey: "x" })).toEqual(forbidden);
    expect((await listReportItems(backend().context())).map((item) => item.id)).not.toContain(id);
    const offered = await actions.fields("Accounts");
    expect(offered.ok && offered.value.relations.map((item) => item.module)).not.toContain("Deals");
  });

  it("gets dashboards and their record lists over the same rows", async () => {
    await mixed();
    const { id } = await save();
    const component = {
      id: "c",
      type: "column" as const,
      title: "Accounts",
      reportId: id,
      module: "Accounts",
      criteria: null,
      measure: { function: "count" as const },
      dateField: "Created_Time",
      grouping: { field: "Account_Name", direction: "asc" as const },
      order: "group" as const,
      limit: null,
      period: null,
      compare: false,
      target: null,
      rows: [],
      width: 6,
      height: 3,
    };
    const points = async () => {
      const { results } = await runComponents(backend().context(), [component], null);
      const [result] = results;
      return result?.state === "ready"
        ? result.points.map((point) => [point.key, point.count])
        : result;
    };
    const records = (group: string) =>
      listComponentRecords(
        backend().context(),
        {
          id: "d",
          revision: 1,
          name: "D",
          description: "",
          folder: "",
          access: "everyone",
          sharedUsers: [],
          sharedRoles: [],
          period: null,
          components: [component],
        },
        { component: "c", group },
      );
    expect(await points()).toEqual([
      ["RT Open", 2],
      ["RT Secret", 1],
    ]);
    const listed = await records("RT Open");
    expect(listed?.result.rowCount).toBe(2);
    expect(JSON.stringify(listed?.result.rows)).toContain("RT theirs");
    backend().privateModules.add("Accounts").add("Deals");
    backend().signInAs("member");
    expect(await points()).toEqual([["RT Open", 1]]);
    const own = await records("RT Open");
    expect(own?.result.rowCount).toBe(1);
    expect(JSON.stringify(own)).not.toMatch(/RT theirs|Secret/);
    expect((await records("RT Secret"))?.result.rowCount).toBe(0);
    backend().hiddenModules.add("Deals");
    expect(await points()).toMatchObject({ state: "unavailable", reason: "forbidden" });
    expect(await records("RT Open")).toBeNull();
  });
});

describe("the builder", () => {
  it("offers the nested module controls, calendar quarter and distinct module counts in the editor", async () => {
    const definition = await save();
    render(
      <LanguageProvider language="en">
        <ReportEditScreen orgSlug="org" definition={definition} folders={[]} actions={actions} />
      </LanguageProvider>,
    );
    const user = userEvent.setup();
    await screen.findByRole("tab", { name: "Columns" });
    await user.click(await screen.findByRole("button", { name: "Select Related Modules" }));
    expect(screen.getByRole("button", { name: "Select Child Module for Deals" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Select Parent Module for Deals" }));
    await user.click(
      within(screen.getByRole("region", { name: "Parent Module" })).getByRole("button", {
        name: /Select Parent Module for Deals/,
      }),
    );
    await user.click(await screen.findByRole("option", { name: "Contacts (Contact Name)" }));
    expect(await screen.findByRole("region", { name: "Deals › Contacts" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Edit Column Groups" }));
    await user.click(screen.getByRole("checkbox", { name: "Closing Date (Deals)" }));
    const period = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Closing Date (Deals) period",
    });
    const units = [...period.options].map(({ value }) => value);
    expect(units.slice(units.indexOf("month"), units.indexOf("month") + 3)).toEqual([
      "month",
      "calendar_quarter",
      "calendar_year",
    ]);
    await user.selectOptions(period, "calendar_quarter");
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Edit Aggregate Columns" }));
    expect(screen.queryByRole("checkbox", { name: "Unique count of Account Name" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Unique count of Accounts" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(await backend().ports.reports.get(backend().context(), definition.id)).toMatchObject({
      ok: true,
      value: {
        related: [
          deals,
          { from: DEALS, type: "parent", module: "Contacts", link: "Contact_Name", include: "all" },
        ],
        grouping: [{ field: `${DEALS}.Closing_Date`, unit: "calendar_quarter", axis: "column" }],
        aggregates: [{ field: recordCountPath("Accounts"), function: "unique" }],
      },
    });
  });

  it("adds a related module, saves, reopens and removes it with everything that used it", async () => {
    const one = await account("One");
    await deal("a", one, 10);
    const definition = await save({
      ...base,
      columns: ["Account_Name"],
      related: undefined as never,
    });
    const open = (report: typeof definition) =>
      render(
        <LanguageProvider language="en">
          <ReportEditScreen orgSlug="org" definition={report} folders={[]} actions={actions} />
        </LanguageProvider>,
      );
    open(definition);
    const user = userEvent.setup();
    const pick = async (section: string, ...names: string[]) => {
      await user.click(await screen.findByRole("button", { name: `Edit ${section}` }));
      for (const name of names) await user.click(screen.getByRole("checkbox", { name }));
      await user.click(screen.getByRole("button", { name: "Done" }));
    };
    const store = async () => {
      await user.click(screen.getByRole("button", { name: "Save" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
    };
    const picture = () =>
      user.click(screen.getByRole("button", { name: "Select Related Modules" }));
    await screen.findByRole("tab", { name: "Columns" });
    await picture();
    const focused = () => document.activeElement?.getAttribute("aria-label");
    await user.click(await screen.findByRole("button", { name: "Add child module" }));
    // The button pressed is gone: the keyboard goes on where the module is chosen.
    expect(focused()).toBe("Child Module");
    await user.click(screen.getByRole("button", { name: /Select Child Module/ }));
    await user.click(await screen.findByRole("option", { name: "Deals (Account Name)" }));
    const matching = await screen.findByRole("radio", { name: /Exclusive/ });
    await waitFor(() => expect(focused()).toBe("Deals"));
    await user.click(matching);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(focused()).toBe("Deals");
    expect(screen.getByText("Only Accounts with Deals")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Accounts & 1 Related Module")).toBeTruthy();
    await pick("Columns", "Amount (Deals)");
    await pick("Row Groups", "Stage (Deals)");
    await pick("Aggregate Columns", "Sum of Amount (Deals)");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort by" }),
      "Closing Date (Deals)",
    );
    await store();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const read = async () => {
      const found = await backend().ports.reports.get(backend().context(), definition.id);
      if (!found.ok) throw new Error(found.error.code);
      return found.value;
    };
    const stored = await read();
    expect(stored).toMatchObject({
      columns: ["Account_Name", `${DEALS}.Amount`],
      grouping: [{ field: `${DEALS}.Stage`, direction: "asc" }],
      sort: { field: `${DEALS}.Closing_Date`, direction: "asc" },
      related: [{ ...deals, include: "matching" }],
    });
    cleanup();
    open(stored);
    expect(
      await screen.findByRole(
        "button",
        { name: /^Move Stage \(Deals\).*arrow/ },
        { timeout: 8000 },
      ),
    ).toBeTruthy();
    await picture();
    await user.click(await screen.findByRole("button", { name: "Remove Deals" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await store();
    await waitFor(async () => expect((await read()).revision).toBe(3));
    expect(await read()).toMatchObject({ columns: ["Account_Name"], grouping: [], sort: null });
    expect(await read()).not.toHaveProperty("related");
  });

  it("refuses more groups than the picture of a report has room for, also without the screen", async () => {
    const levels = (rows: number, columns: number) => ({
      ...{ module: "Deals", columns: ["Deal_Name"], related: [], sort: null, criteria: null },
      grouping: ["Stage", "Lead_Source", "Type", "Owner", "Account_Name", "Next_Step"]
        .slice(0, rows + columns)
        .map((field, at) => ({
          ...{ field, direction: "asc" as const },
          ...(at >= rows && { axis: "column" as const }),
        })),
    });
    const send = async (rows: number, columns: number) =>
      (
        await actions.save(
          { ...base, ...levels(rows, columns) },
          { idempotencyKey: crypto.randomUUID() },
        )
      ).ok;
    expect(await send(3, 2)).toBe(true);
    expect(await send(4, 0)).toBe(false);
    expect(await send(1, 3)).toBe(false);
  });

  it("names the module of a related column in both languages and exports it", async () => {
    const one = await account("One");
    await deal("a", one, 10);
    await deal("b", one, 5);
    const { id } = await save({
      aggregates: [{ field: `${DEALS}.Amount`, function: "sum" }],
      grouping: [{ field: `${DEALS}.Stage`, direction: "asc" }],
    });
    const show = async (language: "en" | "tr") => {
      cleanup();
      const ctx = backend().context();
      const initialResult = await runStoredReport(ctx, id);
      const item = (await listReportItems(ctx)).find((row) => row.id === id);
      if (!initialResult || !item) throw new Error("Report missing");
      render(
        <LanguageProvider language={language}>
          <ReportResultScreen
            orgSlug="org"
            initialResult={initialResult}
            item={item}
            canExport
            actions={items}
          />
        </LanguageProvider>,
      );
    };
    await show("tr");
    expect(screen.getByRole("columnheader", { name: "Tutar (Satış Fırsatları)" })).toBeTruthy();
    expect(screen.getByText("Toplam Kayıtlar: 2")).toBeTruthy();
    await show("en");
    expect(screen.getByRole("columnheader", { name: "Deal Name (Deals)" })).toBeTruthy();
    const files: Blob[] = [];
    URL.createObjectURL = (value) => {
      files.push(value as Blob);
      return "blob:test";
    };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(await screen.findByRole("menuitem", { name: "CSV, details only" }));
    await waitFor(() => expect(files).toHaveLength(1));
    const text = ((await files[0]?.text()) ?? "").replace("\ufeff", "").trim().split(/\r?\n/);
    expect(text[0]).toBe("Stage (Deals),Account Name,Deal Name (Deals),Amount (Deals)");
    expect(text.slice(1).sort()).toEqual([
      "Qualification,RT One,RT a,10",
      "Qualification,RT One,RT b,5",
    ]);
    expect(within(screen.getByRole("table")).getAllByRole("row").length).toBe(5);
    vi.restoreAllMocks();
  });
});

import type { DashboardComponent } from "@crm/core/dashboards/types";

it("creates and manages picklist categories from row groups, then saves and hides their restricted source", async () => {
  backend().signInAs("member");
  const accountId = await account("Categories");
  await deal("First category", accountId, 10);
  await deal("Second category", accountId, 20, { Stage: "Needs Analysis" });
  const definition = await save();
  const user = userEvent.setup();
  render(
    <LanguageProvider language="en">
      <ReportEditScreen orgSlug="org" definition={definition} folders={[]} actions={actions} />
    </LanguageProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Edit Row Groups" }));
  await user.click(screen.getByRole("button", { name: "New Category Column" }));
  const dialog = within(await screen.findByRole("dialog", { name: "New Category Column" }));
  await user.click(dialog.getByRole("button", { name: /Select Source Column/ }));
  await user.click(await screen.findByRole("option", { name: "Stage (Deals)" }));
  await user.type(dialog.getByPlaceholderText("Example: Age Category"), "Stage bucket");
  await user.click(dialog.getByRole("button", { name: "Next" }));
  expect(dialog.getByText("No categories have been created yet")).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: "Create Category" }));
  const picker = within(await screen.findByRole("dialog", { name: "Create Category" }));
  await user.type(picker.getByPlaceholderText("Enter category name"), "Open");
  await user.type(picker.getByRole("searchbox"), "qualif");
  await user.click(picker.getByRole("checkbox", { name: "Qualification" }));
  await user.click(picker.getByRole("button", { name: "Done" }));
  expect(await dialog.findByText("Open")).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: /Remaining uncategorized values/ }));
  const remaining = within(await screen.findByRole("dialog", { name: /Uncategorized/ }));
  await user.click(remaining.getByRole("checkbox", { name: "Needs Analysis" }));
  expect(remaining.getByRole("status").textContent).toBe("1 Values Selected.");
  await user.click(remaining.getByRole("button", { name: "Move to" }));
  await user.click(await screen.findByRole("menuitem", { name: "Open" }));
  expect(remaining.queryByRole("checkbox", { name: "Needs Analysis" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: /Uncategorized/ })).toBeNull();
  await user.click(
    await dialog.findByRole("checkbox", { name: "Show blank values as a separate category" }),
  );
  await user.click(dialog.getByRole("button", { name: "Done" }));
  expect(dialog.getByText("Default category name is required.")).toBeTruthy();
  expect(dialog.getByText("Category name is required.")).toBeTruthy();
  await user.type(dialog.getByPlaceholderText("Enter default category name"), "Other");
  await user.type(dialog.getByPlaceholderText("Enter category name for blank values"), "Blank");
  await user.click(dialog.getByRole("button", { name: "Done" }));
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Stage bucket" }).checked).toBe(
    true,
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Edit Columns" }));
  await user.click(screen.getByRole("checkbox", { name: "Stage bucket" }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(assign).toHaveBeenCalled());
  const saved = await backend().ports.reports.get(backend().context(), definition.id);
  if (!saved.ok || !saved.value.categories?.[0]) throw new Error("Missing saved category");
  const category = saved.value.categories[0];
  const path = categoryPath(category);
  expect(saved.value.columns).toContain(path);
  expect(saved.value.grouping).toEqual([{ field: path, direction: "asc" }]);
  expect(category).toMatchObject({
    categories: [{ name: "Open", values: ["Qualification", "Needs Analysis"] }],
  });
  expect(await items.export(definition.id)).toMatchObject({
    ok: true,
    value: {
      groups: [{ key: "0", count: 2 }],
      rows: [{ values: expect.arrayContaining(["0"]) }, { values: expect.arrayContaining(["0"]) }],
    },
  });
  cleanup();
  render(
    <LanguageProvider language="en">
      <ReportEditScreen orgSlug="org" definition={saved.value} folders={[]} actions={actions} />
    </LanguageProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Edit Row Groups" }));
  await user.click(screen.getByRole("button", { name: "Actions for Stage bucket" }));
  await user.click(await screen.findByRole("menuitem", { name: "Manage" }));
  expect(await screen.findByRole("dialog", { name: "New Category Column" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Actions for Stage bucket" }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByText("Stage bucket")).toBeNull());

  backend().hiddenFields.add("Deals.Stage");
  backend().signInAs("member");
  expect(await items.refresh(definition.id)).toMatchObject({
    ok: true,
    value: { grouping: [], notes: ["hiddenFields"] },
  });
  expect(
    await actions.run({
      ...base,
      categories: [category],
      columns: [path],
    }),
  ).toEqual({ ok: false, error: { code: "forbidden" } });
  expect(
    await actions.save(
      {
        ...base,
        categories: [category],
        columns: [path],
      },
      { idempotencyKey: "restricted-category" },
    ),
  ).toEqual({ ok: false, error: { code: "forbidden" } });
  const stored = await storedInput(backend().context(), definition.id);
  if (!stored) throw new Error("Missing report");
  const redacted = await editableReportInput(backend().context(), stored.input);
  expect(redacted.categories).toEqual([]);
  expect(redacted.columns).not.toContain(path);
  expect(
    await actions.save(
      { ...redacted, description: "Updated without access to the source" },
      { id: definition.id, expectedRevision: stored.revision },
    ),
  ).toMatchObject({ ok: true, value: { categories: [], grouping: [] } });
  expect((await storedInput(backend().context(), definition.id))?.input.categories).toEqual([
    category,
  ]);
  backend().hiddenFields.delete("Deals.Stage");
  const current = await storedInput(backend().context(), definition.id);
  if (!current) throw new Error("Missing report after update");
  expect(
    await actions.save(base, { id: definition.id, expectedRevision: current.revision }),
  ).toMatchObject({ ok: true });
  expect((await storedInput(backend().context(), definition.id))?.input).not.toHaveProperty(
    "categories",
  );
});

it("validates numeric category boundaries in the Turkish column picker", async () => {
  const definition = await save();
  render(
    <LanguageProvider language="tr">
      <ReportEditScreen orgSlug="org" definition={definition} folders={[]} actions={actions} />
    </LanguageProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Düzenle: Sütunlar" }));
  await user.click(screen.getByRole("button", { name: "Yeni Kategori Sütun" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Yeni Kategori Sütun" }));
  await user.click(dialog.getByRole("button", { name: /Kaynak Sütununu Seçin/ }));
  await user.click(await screen.findByRole("option", { name: "Tutar (Satış Fırsatları)" }));
  await user.type(dialog.getByPlaceholderText("Örnek: Yaş Kategorisi"), "Tutar Grubu");
  await user.click(dialog.getByRole("button", { name: "Sonraki" }));

  await user.click(dialog.getByRole("button", { name: "Aralık ayarları" }));
  await user.click(await screen.findByRole("menuitem", { name: "Düşük Aralık Ekle" }));
  await user.type(dialog.getByPlaceholderText("Düşük Aralık"), "Düşük");
  await user.type(dialog.getByPlaceholderText("Orta Aralık"), "Orta");
  await user.type(dialog.getByPlaceholderText("Yüksek Aralık"), "Yüksek");
  const [start, highStart] = dialog.getAllByRole<HTMLInputElement>("textbox", {
    name: "Aralık Başlangıcı (≥)",
  });
  const [lowEnd, middleEnd] = dialog.getAllByRole<HTMLInputElement>("textbox", {
    name: "Aralık Bitişi (<)",
  });
  if (!start || !highStart || !lowEnd || !middleEnd) throw new Error("Missing range inputs");
  await user.type(start, "0");
  await user.type(lowEnd, "10");
  await user.type(middleEnd, "100");
  expect(highStart.disabled).toBe(true);
  expect(highStart.value).toBe("100");

  await user.type(dialog.getByPlaceholderText("Varsayılan kategori adını girin"), "Diğer");
  await user.click(dialog.getByRole("button", { name: "Bitti" }));
  expect(dialog.getByRole("alert").textContent).toBe(
    "Aralık başlangıcı bitişinden küçük olmalı ve aralıklar çakışmamalıdır.",
  );
  await user.clear(lowEnd);
  await user.type(lowEnd, "0");
  await user.click(dialog.getByRole("button", { name: "Bitti" }));
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Tutar Grubu" }).checked).toBe(
    true,
  );
});
