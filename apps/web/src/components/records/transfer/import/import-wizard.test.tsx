import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { ImportWizard } from "./import-wizard";
import type { ImportJob, ImportPreview, ImportWizardClient } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const preview: ImportPreview = {
  uploadId: "u1",
  fileName: "a.csv",
  kind: "csv",
  charset: "UTF-8",
  delimiter: ",",
  headers: ["Email"],
  sampleRows: [["a@b.test"]],
  rowCount: 1,
  suggestedMapping: [{ column: 0, field: "Email" }],
  fields: [{ apiName: "Email", label: "Email", required: false, type: "email" }],
  columns: [{ type: "email" }],
  defaultMatchField: "Email",
  matchFields: [
    { field: "Email", label: "Email" },
    { field: "id", label: "Record Id" },
  ],
};

function job(over: Partial<ImportJob> = {}): ImportJob {
  return {
    id: "j",
    module: "Leads",
    fileName: "a.csv",
    createdBy: { id: "u", name: "U" },
    createdAt: "2026-01-01T00:00:00Z",
    status: "completed",
    counts: { created: 2, updated: 1, skipped: 0, errors: 0 },
    undoable: true,
    rows: [],
    ...over,
  };
}

function setup(client: Partial<ImportWizardClient> = {}) {
  const full: ImportWizardClient = {
    sampleCsvUrl: "/sample.csv",
    preview: vi.fn().mockResolvedValue(preview),
    run: vi.fn().mockResolvedValue(job()),
    ...client,
  };
  const onCancel = vi.fn();
  const onDone = vi.fn();
  render(
    <ImportWizard
      module="Leads"
      moduleLabel="Leads"
      client={full}
      onCancel={onCancel}
      onDone={onDone}
      historyHref="/history"
    />,
  );
  return { full, onCancel, onDone };
}

const csv = () => new File(["Email\na@b.test"], "a.csv", { type: "text/csv" });
const input = () => screen.getByTestId("csv-input") as HTMLInputElement;
const next = () => screen.getByRole("button", { name: "Next" });

async function toStep2(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(input(), csv());
  await user.click(next());
  await screen.findByText("How should records be handled?");
}

test("Next is disabled until a file is chosen", async () => {
  const user = userEvent.setup();
  setup();
  expect(next().hasAttribute("disabled") || next().getAttribute("aria-disabled") === "true").toBe(
    true,
  );
  await user.upload(input(), csv());
  expect(next().hasAttribute("disabled")).toBe(false);
});

test("the Turkish upload step presents supported files, sample downloads and enforced limits", async () => {
  render(
    <LanguageProvider language="tr">
      <ImportWizard
        module="Leads"
        moduleLabel="Müşteri Adayları"
        client={{
          sampleCsvUrl: "/sample.csv",
          sampleXlsxUrl: "/sample.xlsx",
          preview: vi.fn().mockResolvedValue(preview),
          run: vi.fn(),
        }}
        onCancel={vi.fn()}
        onDone={vi.fn()}
        historyHref="/history"
      />
    </LanguageProvider>,
  );
  expect(await screen.findByRole("heading", { name: "Müşteri Adaylarını Aktar" })).toBeTruthy();
  const steps = screen.getByRole("list", { name: "İçe aktarma adımları" });
  expect(within(steps).getByText("Dosya Yükle").getAttribute("aria-current")).toBe("step");
  const drop = screen.getByRole("group", { name: "Dosya yükle" });
  expect(within(drop).getByRole("button", { name: "Dosyalara Gözat" })).toBeTruthy();
  expect(within(drop).getByText("Desteklenen dosya türleri: CSV, XLSX, VCF")).toBeTruthy();
  expect(within(drop).getByRole("link", { name: "CSV" }).getAttribute("href")).toBe("/sample.csv");
  expect(within(drop).getByRole("link", { name: "XLSX" }).getAttribute("href")).toBe(
    "/sample.xlsx",
  );
  expect(screen.getByText("Bir dosyada en fazla 5.000 veri satırı olabilir.")).toBeTruthy();
  await userEvent.upload(input(), csv());
  await userEvent.click(screen.getByRole("button", { name: "İleri" }));
  await waitFor(() =>
    expect(within(steps).getByText("Kayıt İşleme").getAttribute("aria-current")).toBe("step"),
  );
});

test("another kind of file shows an error", async () => {
  const user = userEvent.setup({ applyAccept: false });
  setup();
  await user.upload(input(), new File(["x"], "a.pdf"));
  expect(screen.getByText("Only CSV, XLSX and VCF files are supported.")).toBeTruthy();
});

test("preview error code is shown readably", async () => {
  const user = userEvent.setup();
  setup({ preview: vi.fn().mockRejectedValue({ code: "file_too_large" }) });
  await user.upload(input(), csv());
  await user.click(next());
  expect(await screen.findByText("File exceeds the 25 MB limit.")).toBeTruthy();
});

test("Notify Email checkbox is disabled for a later module", () => {
  setup();
  const box = screen.getByRole("checkbox", { name: /Notify me by email/ });
  expect(box.getAttribute("data-later-module")).toBe("M10");
});

test("mode change reveals match field and checkbox; Back keeps state; Import sends settings", async () => {
  const user = userEvent.setup();
  const { full } = setup();
  await toStep2(user);
  expect(screen.queryByText("Find existing records by")).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Both" }));
  expect(screen.getByText("Find existing records by")).toBeTruthy();
  const ignore = screen.getByRole("checkbox", { name: /Don't update empty/ }) as HTMLInputElement;
  expect(ignore.checked).toBe(true);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect((screen.getByRole("radio", { name: "Both" }) as HTMLInputElement).checked).toBe(true);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed");
  expect(full.run).toHaveBeenCalledWith("u1", {
    mode: "both",
    matchField: "Email",
    ignoreEmptyOnUpdate: true,
    mapping: preview.suggestedMapping,
    defaults: [],
  });
});

test("summary shows counts and truncates error rows at 50", async () => {
  const user = userEvent.setup();
  const rows = Array.from({ length: 53 }, (_, i) => ({
    row: i + 2,
    outcome: "error" as const,
    code: "invalid_value",
    field: "Email",
  }));
  const { onDone } = setup({
    run: vi.fn().mockResolvedValue(
      job({
        status: "completed_with_errors",
        counts: { created: 2, updated: 1, skipped: 0, errors: 53 },
        rows,
      }),
    ),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed with errors");
  expect(screen.getByTestId("count-added").textContent).toBe("2");
  expect(screen.getByTestId("count-updated").textContent).toBe("1");
  expect(screen.getAllByRole("row")).toHaveLength(51);
  expect(screen.getByText("and 3 more")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View import history" }).getAttribute("href")).toBe(
    "/history",
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(onDone).toHaveBeenCalled();
});

test("Cancel with a file asks for confirmation; without a file cancels directly", async () => {
  const user = userEvent.setup();
  const { onCancel } = setup();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await user.upload(input(), csv());
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByText("Discard this import?")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(2));
});

test("default match field skips the record id entry", async () => {
  const user = userEvent.setup();
  const idFirst = {
    ...preview,
    matchFields: [
      { field: "id", label: "Record Id" },
      { field: "Email", label: "Email" },
    ],
  };
  const { full } = setup({ preview: vi.fn().mockResolvedValue(idFirst) });
  await toStep2(user);
  await user.click(screen.getByRole("radio", { name: "Both" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed");
  expect(vi.mocked(full.run).mock.calls[0]?.[1].matchField).toBe("Email");
});

test("file size uses the decimal 25 MB server budget before preview", async () => {
  const user = userEvent.setup();
  const { full } = setup();
  const file = csv();
  Object.defineProperty(file, "size", { value: 25_000_001, configurable: true });
  await user.upload(input(), file);
  expect(screen.getByRole("alert").textContent).toBe("File exceeds the 25 MB limit.");
  expect(full.preview).not.toHaveBeenCalled();
  Object.defineProperty(file, "size", { value: 25_000_000 });
  await user.upload(input(), file);
  await user.click(next());
  await screen.findByText("How should records be handled?");
  expect(full.preview).toHaveBeenCalledWith(file, "UTF-8");
});

test("a duplicate-header failure explains itself instead of the generic message", async () => {
  const user = userEvent.setup();
  setup({ preview: vi.fn().mockRejectedValue({ code: "malformed_csv" }) });
  await user.upload(input(), csv());
  await user.click(next());
  expect(await screen.findByText("The file is not a valid CSV file.")).toBeTruthy();
  expect(screen.queryByText("Something went wrong. Try again.")).toBeNull();
});

test("summary counts each row once and lists values left empty", async () => {
  const user = userEvent.setup();
  setup({
    run: vi.fn().mockResolvedValue(
      job({
        status: "completed_with_errors",
        counts: { created: 10, updated: 0, skipped: 2, errors: 1, warnings: 2 },
        rows: [
          { row: 3, outcome: "skipped", code: "already_exists" },
          { row: 4, outcome: "error", code: "required_missing", field: "Last_Name" },
          { row: 5, outcome: "warning", code: "value_cleared", field: "Billing_State" },
          { row: 6, outcome: "warning", code: "owner_defaulted", field: "Owner" },
        ],
      }),
    ),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed with errors");
  expect(screen.getByTestId("count-skipped").textContent).toBe("2");
  expect(screen.getByTestId("count-failed").textContent).toBe("1");
  expect(screen.getByTestId("count-warnings").textContent).toBe("2");
  expect(screen.getByText("Rows imported with warnings")).toBeTruthy();
  expect(screen.getByText("Billing_State")).toBeTruthy();
  expect(screen.getByText("Owner not found; assigned to the importing user")).toBeTruthy();
  expect(screen.getByText("Warnings")).toBeTruthy();
});

const manyWarnings = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    row: index + 2,
    outcome: "warning" as const,
    code: "value_cleared",
    field: "Billing_State",
  }));

test("an import with warnings but no failed row says it completed with warnings", async () => {
  const user = userEvent.setup();
  setup({
    run: vi.fn().mockResolvedValue(
      job({
        status: "completed_with_errors",
        counts: { created: 3, updated: 0, skipped: 0, errors: 0, warnings: 1 },
        rows: manyWarnings(1),
      }),
    ),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed with warnings");
  expect(screen.queryByText("Import completed with errors")).toBeNull();
});

test("every warning is reachable: pages grow by show more and show all lists them all", async () => {
  const user = userEvent.setup();
  setup({
    run: vi.fn().mockResolvedValue(
      job({
        status: "completed_with_errors",
        counts: { created: 200, updated: 0, skipped: 0, errors: 0, warnings: 120 },
        rows: manyWarnings(120),
      }),
    ),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByText("Import completed with warnings");
  const body = () => screen.getByTestId("warning-rows").querySelectorAll("tbody tr");
  expect(body()).toHaveLength(50);
  expect(screen.getByText("and 70 more")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Show 50 more" }));
  expect(body()).toHaveLength(100);
  await user.click(screen.getByRole("button", { name: "Show all (120)" }));
  expect(body()).toHaveLength(120);
  expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  expect(screen.getByText("121")).toBeTruthy();
});

test("the warnings and errors can be downloaded as a CSV", async () => {
  const user = userEvent.setup();
  let blob: Blob | undefined;
  const create = vi.fn((value: Blob) => {
    blob = value;
    return "blob:issues";
  });
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  setup({
    run: vi.fn().mockResolvedValue(
      job({
        fileName: "people.csv",
        status: "completed_with_errors",
        counts: { created: 1, updated: 0, skipped: 1, errors: 1, warnings: 1 },
        rows: [
          { row: 2, outcome: "warning", code: "value_cleared", field: "Billing_State" },
          { row: 3, outcome: "error", code: "required_missing", field: "Last_Name" },
          { row: 4, outcome: "skipped", code: "already_exists" },
        ],
      }),
    ),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Import" }));
  await user.click(
    await screen.findByRole("button", { name: "Download warnings and errors (CSV)" }),
  );
  expect(click).toHaveBeenCalledTimes(1);
  const bytes = new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0));
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(await blob?.text()).toBe(
    [
      "Row,Type,Field,Reason",
      "2,Warning,Billing_State,Value does not fit the field and was left empty",
      "3,Error,Last_Name,Required value is missing",
      "4,Skipped,,Record already exists",
      "",
    ].join("\r\n"),
  );
  click.mockRestore();
});

test("the Turkish headings name the outcome", async () => {
  const { translator } = await import("@/i18n/catalogs");
  const t = translator("tr");
  expect(t("records.transfer.titleCompletedWithWarnings")).toBe(
    "İçe aktarma tamamlandı (uyarılarla)",
  );
  expect(t("records.transfer.titleCompletedWithErrors")).toBe("İçe aktarma hatalarla tamamlandı");
});

test("steps run in the documented order: upload, record handling, field mapping", () => {
  setup();
  const list = screen.getByRole("list", { name: "Import steps" });
  const steps = within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
  expect(steps).toEqual(["1. Upload File", "2. Record Handling", "3. Field Mapping"]);
});

test("the chosen assignment rule goes with new records, not with an update-only import", async () => {
  const user = userEvent.setup();
  const { full } = setup({
    preview: vi
      .fn()
      .mockResolvedValue({ ...preview, assignmentRules: [{ id: "rule-1", name: "Web leads" }] }),
  });
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: /Assign owners with a rule/ }));
  await user.click(await screen.findByRole("option", { name: "Web leads" }));
  await user.click(screen.getByRole("radio", { name: /^Update/ }));
  expect(screen.queryByRole("button", { name: /Assign owners with a rule/ })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Both" }));
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "Import" }));
  expect(full.run).toHaveBeenCalledWith(
    preview.uploadId,
    expect.objectContaining({ assignmentRuleId: "rule-1" }),
  );
});

test("the detected separator is shown after the preview and can be corrected", async () => {
  const user = userEvent.setup();
  const detected = vi.fn().mockResolvedValue({ ...preview, delimiter: ";" });
  const { full } = setup({ preview: detected });
  expect(screen.getByRole("button", { name: /Separator/ }).textContent).toContain(
    "Detect automatically",
  );
  await toStep2(user);
  expect(detected).toHaveBeenLastCalledWith(expect.any(File), "UTF-8");
  await user.click(screen.getByRole("button", { name: "Back" }));
  const separator = await screen.findByRole("button", { name: /Separator/ });
  expect(separator.textContent).toContain("Semicolon (;)");
  await user.click(separator);
  await user.click(await screen.findByRole("option", { name: "Tab" }));
  await user.click(next());
  await screen.findByText("How should records be handled?");
  expect(full.preview).toHaveBeenLastCalledWith(expect.any(File), "UTF-8", "\t");
});

const xlsx = () => new File(["x"], "a.xlsx");

test("the sheet of a spreadsheet with several is asked for before anything else", async () => {
  const user = userEvent.setup();
  const { delimiter: _none, ...rest } = preview;
  const read = vi.fn(
    async (_file: File, _charset: string, _separator?: string, sheet?: string) => ({
      ...rest,
      kind: "xlsx" as const,
      sheets: ["Notlar", "Adaylar"],
      sheet: sheet ?? "Notlar",
    }),
  );
  setup({ preview: read });
  await user.upload(input(), xlsx());
  // Neither says anything about a spreadsheet.
  expect(screen.queryByRole("button", { name: /Character encoding/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Separator/ })).toBeNull();
  await user.click(next());
  await user.click(await screen.findByRole("button", { name: /Sheet/ }));
  await user.click(await screen.findByRole("option", { name: "Adaylar" }));
  await user.click(next());
  await screen.findByText("How should records be handled?");
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith(expect.any(File), "UTF-8", undefined, "Adaylar");
});

test("a spreadsheet is not read again for the sheet it was read for", async () => {
  const user = userEvent.setup();
  const read = vi
    .fn()
    .mockResolvedValue({ ...preview, kind: "xlsx", sheets: ["Bir", "İki"], sheet: "Bir" });
  setup({ preview: read });
  await user.upload(input(), xlsx());
  await user.click(next());
  await screen.findByRole("button", { name: /Sheet/ });
  await user.click(next());
  await screen.findByText("How should records be handled?");
  expect(read).toHaveBeenCalledTimes(1);
});

test("an old spreadsheet is refused with what to do about it", async () => {
  const user = userEvent.setup({ applyAccept: false });
  setup();
  await user.upload(input(), new File(["x"], "a.xls"));
  expect(screen.getByRole("alert").textContent).toContain("Save the file as .xlsx");
});

test("new records say how repeated ones are found and whether automation runs", async () => {
  const user = userEvent.setup();
  const { full } = setup();
  await toStep2(user);
  await user.click(screen.getByRole("button", { name: /Skip records that already exist/ }));
  await user.click(await screen.findByRole("option", { name: "Don't check, add every row" }));
  await user.click(screen.getByRole("checkbox", { name: /Run workflow rules/ }));
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "Import" }));
  expect(full.run).toHaveBeenCalledWith(
    "u1",
    expect.objectContaining({ mode: "add", matchField: null, triggerAutomation: false }),
  );
});

test("the rows that were not taken can be downloaded as they were", async () => {
  const user = userEvent.setup();
  let blob: Blob | undefined;
  Object.assign(URL, {
    createObjectURL: vi.fn((value: Blob) => {
      blob = value;
      return "blob:rows";
    }),
    revokeObjectURL: vi.fn(),
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const refusedRows = vi
    .fn()
    .mockResolvedValue({ headers: ["Ad", "Telefon"], rows: [{ row: 7, cells: ["", "+90 1"] }] });
  setup({
    refusedRows,
    run: vi.fn().mockResolvedValue(
      job({
        status: "completed_with_errors",
        counts: { created: 1, updated: 0, skipped: 0, errors: 1 },
        refusedKept: true,
        rows: [{ row: 7, outcome: "error", code: "required_missing", field: "Last_Name" }],
      }),
    ),
  });
  await toStep2(user);
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "Import" }));
  await user.click(
    await screen.findByRole("button", { name: "Download skipped and failed rows (XLSX)" }),
  );
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  const text = (await blob?.text()) ?? "";
  for (const value of [
    "Telefon",
    "Reason not imported",
    "+90 1",
    "Required value is missing (Last_Name)",
  ])
    expect(text).toContain(value);
  // No cell of a spreadsheet can hold this one, and nothing of it may be lost.
  const long = `${"a".repeat(32_767)}END`;
  refusedRows.mockResolvedValue({
    ...{ headers: ["Not"], rows: [{ row: 7, cells: [long] }], missing: 2 },
  });
  expect(screen.queryByRole("status")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Download skipped and failed rows (XLSX)" }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
  expect(click.mock.contexts.map((link) => (link as HTMLAnchorElement).download.slice(-5))).toEqual(
    [expect.stringMatching(/\.xlsx$/), expect.stringMatching(/\.csv$/)],
  );
  expect(blob?.type).toContain("text/csv");
  expect(await blob?.text()).toContain(long);
  await screen.findByText(/2 more rows were not taken/);
  click.mockRestore();
});

const quotePreview: ImportPreview = {
  ...preview,
  headers: ["Key", "Subject"],
  sampleRows: [["A", "Quote A"]],
  fields: [{ apiName: "Subject", label: "Subject", required: true, type: "text" }],
  columns: [{ type: "text" }, { type: "text" }],
  suggestedMapping: [
    { column: 0, field: null },
    { column: 1, field: "Subject" },
  ],
  matchFields: [{ field: "Subject", label: "Subject" }],
  defaultMatchField: "Subject",
};

function quoteWizard(client: ImportWizardClient) {
  return render(
    <ImportWizard
      module="Quotes"
      moduleLabel="Quotes"
      dependentLists={[{ apiName: "Quoted_Items", label: "Quoted Items" }]}
      client={client}
      onCancel={() => {}}
      onDone={() => {}}
      historyHref="/history"
    />,
  );
}

test("uploads a dependent sheet and requires both parent choices before import", async () => {
  const user = userEvent.setup();
  const { delimiter: _delimiter, ...sheetPreview } = quotePreview;
  const dependent: ImportPreview = {
    ...sheetPreview,
    uploadId: "lines",
    fileName: "lines.xlsx",
    kind: "xlsx",
    sheets: ["First", "Second"],
    sheet: "First",
    fields: [{ apiName: "Product_Name", label: "Product Name", required: false, type: "lookup" }],
    headers: ["Parent ID", "Product Name"],
    sampleRows: [["A", "Widget"]],
    parentColumn: 0,
    suggestedMapping: [
      { column: 0, field: null },
      { column: 1, field: "Product_Name" },
    ],
  };
  const read = vi
    .fn<ImportWizardClient["preview"]>()
    .mockImplementation(async (_file, _charset, _delimiter, sheet, field) =>
      field ? { ...dependent, sheet: sheet ?? "First" } : quotePreview,
    );
  const run = vi.fn<ImportWizardClient["run"]>().mockResolvedValue(job({ module: "Quotes" }));
  quoteWizard({ preview: read, run, sampleCsvUrl: "/sample.csv" });
  expect(screen.getByText("Add a file for Quoted Items (optional)")).toBeTruthy();
  await user.upload(input(), new File(["Key,Subject\nA,Quote A"], "quotes.csv"));
  const file = new File(["xlsx"], "lines.xlsx");
  await user.upload(screen.getByTestId("csv-input-Quoted_Items"), file);
  await user.click(next());
  await user.click(await screen.findByRole("button", { name: /Sheet/ }));
  await user.click(await screen.findByRole("option", { name: "Second" }));
  await user.click(next());
  await screen.findByText("How should records be handled?");
  expect(read).toHaveBeenCalledWith(file, "UTF-8", undefined, "Second", "Quoted_Items");
  await user.click(next());
  expect(screen.getByText("Parent ID", { selector: "legend" })).toBeTruthy();
  const start = screen.getByRole("button", { name: /^Import$/ });
  expect(start.hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("button", { name: /Main file column/ }));
  await user.click(await screen.findByRole("option", { name: "Key" }));
  await user.click(start);
  await screen.findByText("Import completed");
  expect(run).toHaveBeenCalledWith(
    "u1",
    expect.objectContaining({
      dependents: [
        {
          uploadId: "lines",
          parentColumn: 0,
          mainColumn: 0,
          mapping: dependent.suggestedMapping,
        },
      ],
    }),
  );
});

test("warns before import without product lines and shows the count on completion", async () => {
  const user = userEvent.setup();
  const run = vi.fn<ImportWizardClient["run"]>().mockResolvedValue(
    job({
      module: "Quotes",
      counts: { created: 2, updated: 0, skipped: 0, errors: 0, createdWithoutLines: 2 },
    }),
  );
  quoteWizard({ preview: async () => quotePreview, run, sampleCsvUrl: "/sample.csv" });
  await user.upload(input(), new File(["Key,Subject\nA,Quote A"], "quotes.csv"));
  await user.click(next());
  await screen.findByText("How should records be handled?");
  await user.click(next());
  expect(
    screen.getByText(
      "You did not add a file of product lines. Documents will be created without lines and with a total of zero.",
    ),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /^Import$/ }));
  expect(await screen.findByText("Documents created without product lines: 2")).toBeTruthy();
});
