import type { ReportInput } from "@crm/core/definitions";
import { DOTTED_DAY_FIRST_FORMAT } from "@crm/core/format";
import type { Criteria, RecordInput } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { reportBuilderActions, reportItemActions } from "@/lib/definitions/bound-actions";
import { listReportItems, reportAccess, runStoredReport } from "@/lib/definitions/reports";
import { FormatProvider } from "@/lib/format-context";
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
