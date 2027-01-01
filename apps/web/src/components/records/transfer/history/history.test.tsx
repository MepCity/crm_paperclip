import type { ImportUndoEffect } from "@crm/core";
import { AppError } from "@crm/core/errors";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ExportHistory } from "./export-history";
import { ImportHistory } from "./import-history";
import type { ExportJob, ImportJob } from "./types";

afterEach(cleanup);
const label = (m: string) => m;
const view = (name: string): ExportJob["scope"] => ({
  kind: "view",
  id: name,
  name,
  systemDefined: true,
  plural: "Leads",
});
const actor = { id: "u1", name: "Ada" };
function imp(over: Partial<ImportJob> = {}): ImportJob {
  return {
    id: "i1",
    module: "Leads",
    fileName: "leads.csv",
    createdBy: actor,
    createdAt: "2026-10-14T10:00:00Z",
    status: "completed_with_errors",
    counts: { created: 3, updated: 1, skipped: 1, errors: 1 },
    undoable: true,
    rows: [
      { row: 4, outcome: "error", code: "required_missing", field: "Last_Name" },
      { row: 6, outcome: "skipped", code: "duplicate_in_file" },
    ],
    ...over,
  };
}
function exp(over: Partial<ExportJob> = {}): ExportJob {
  return {
    id: "e1",
    module: "Leads",
    scope: view("All Leads"),
    request: { fields: "all" },
    file: "stored",
    createdBy: actor,
    createdAt: "2026-10-14T10:00:00Z",
    status: "completed",
    rowCount: 10,
    fileName: "leads.csv",
    ...over,
  };
}
function renderImports(
  jobs: ImportJob[],
  over: {
    canUndo?: boolean;
    onUndo?: (job: ImportJob, confirmed: string) => Promise<void>;
    loadUndo?: () => Promise<ImportUndoEffect>;
  } = {},
) {
  return render(
    <ImportHistory
      jobs={jobs}
      loadUndo={over.loadUndo ?? (async () => ({ imported: 3, related: [], fingerprint: "three" }))}
      onUndo={over.onUndo ?? (async () => {})}
      canUndo={() => over.canUndo ?? true}
      moduleLabel={label}
      tab="history"
    />,
  );
}

test("import history empty state uses the tabbed panel without a retention note", () => {
  renderImports([]);
  expect(screen.getByRole("tab", { name: "Import History" }).getAttribute("aria-selected")).toBe(
    "true",
  );
  expect(within(screen.getByRole("tabpanel")).getByText("No recent imports")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText("Import history is kept for 7 days.")).toBeNull();
});

test("status labels", () => {
  renderImports([
    imp({ id: "a", status: "completed" }),
    imp({ id: "b", status: "failed" }),
    imp({ id: "c", status: "undone" }),
    imp({ id: "d" }),
  ]);
  // "Failed" is also the name of the failed-rows column header.
  const expected: Record<string, number> = { Failed: 2 };
  for (const t of ["Completed", "Failed", "Undone", "Completed with errors"]) {
    expect(screen.getAllByText(t).length).toBe(expected[t] ?? 1);
  }
});

test("View Details lists skipped and error rows with readable reasons", async () => {
  const user = userEvent.setup();
  renderImports([imp()]);
  await user.click(screen.getByRole("button", { name: "View Details" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("A required value is missing.")).toBeTruthy();
  expect(within(dialog).getByText("Last_Name")).toBeTruthy();
  expect(within(dialog).getByText("This record appears more than once in the file.")).toBeTruthy();
});

test.each([
  ["not undoable", { undoable: false }, true],
  ["no created rows", { counts: { created: 0, updated: 1, skipped: 0, errors: 0 } }, true],
  ["canUndo false", {}, false],
])("Undo hidden: %s", (_n, over, can) => {
  renderImports([imp(over as Partial<ImportJob>)], { canUndo: can });
  expect(screen.queryByRole("button", { name: "Undo Import" })).toBeNull();
});

test("Undo confirm, cancel and error", async () => {
  const user = userEvent.setup();
  const onUndo = vi.fn().mockRejectedValueOnce(new Error("Nope")).mockResolvedValue(undefined);
  renderImports([imp()], { onUndo });
  await user.click(screen.getByRole("button", { name: "Undo Import" }));
  let dlg = await screen.findByRole("alertdialog");
  expect(await within(dlg).findByText(/delete the 3 records added/)).toBeTruthy();
  expect(within(dlg).getByText("No other records are deleted with them.")).toBeTruthy();
  await user.click(within(dlg).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onUndo).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Undo Import" }));
  dlg = await screen.findByRole("alertdialog");
  await within(dlg).findByText(/delete the 3 records added/);
  await user.click(within(dlg).getByRole("button", { name: "Undo Import" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Nope");
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Undo Import" }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onUndo).toHaveBeenCalledTimes(2);
  expect(onUndo).toHaveBeenLastCalledWith(expect.objectContaining({ id: "i1" }), "three");
});

test("Undo names what else goes, and counts again when that has changed", async () => {
  const user = userEvent.setup();
  const first = { imported: 2, related: [{ module: "Deals", count: 1 }], fingerprint: "a" };
  const then = {
    imported: 2,
    related: [
      { module: "Deals", count: 2 },
      { module: "Notes", count: 1 },
      { module: "DealHistory", count: 3, label: "Stage History" },
    ],
    hidden: true as const,
    fingerprint: "b",
  };
  const loadUndo = vi.fn().mockResolvedValueOnce(first).mockResolvedValue(then);
  const onUndo = vi
    .fn()
    .mockRejectedValueOnce(new AppError("undo_unconfirmed", "It changed."))
    .mockResolvedValue(undefined);
  renderImports([imp()], { loadUndo, onUndo });
  await user.click(screen.getByRole("button", { name: "Undo Import" }));
  const dlg = await screen.findByRole("alertdialog");
  expect(await within(dlg).findByText(/delete the 2 records added/)).toBeTruthy();
  expect(within(dlg).getByText(/Recycle Bin with them: Deals \(1\)\./)).toBeTruthy();
  const confirm = () => within(dlg).getByRole("button", { name: "Undo Import" });
  await user.click(confirm());
  expect(
    await within(dlg).findByText(/with them: Deals \(2\), Notes \(1\), Stage History \(3\)\./),
  ).toBeTruthy();
  expect(within(dlg).getByText(/not allowed to see/)).toBeTruthy();
  expect(within(dlg).getByRole("alert").textContent).toBe("It changed.");
  await user.click(confirm());
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onUndo.mock.calls.map(([, confirmed]) => confirmed)).toEqual(["a", "b"]);
});

test("Undo that could not be counted deletes nothing and counts again", async () => {
  const user = userEvent.setup();
  const loadUndo = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue({ imported: 1, related: [], fingerprint: "one" });
  const onUndo = vi.fn().mockResolvedValue(undefined);
  renderImports([imp()], { loadUndo, onUndo });
  await user.click(screen.getByRole("button", { name: "Undo Import" }));
  const dlg = await screen.findByRole("alertdialog");
  expect((await within(dlg).findByRole("alert")).textContent).toBe("Offline");
  await user.click(within(dlg).getByRole("button", { name: "Undo Import" }));
  expect(await within(dlg).findByText(/delete the 1 records added/)).toBeTruthy();
  expect(onUndo).not.toHaveBeenCalled();
});

test("export history empty, download, retry", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  const { unmount } = render(
    <ExportHistory jobs={[]} downloadHref={() => "/x"} onRetry={onRetry} moduleLabel={label} />,
  );
  expect(screen.getByText("No exports yet.")).toBeTruthy();
  unmount();
  render(
    <ExportHistory
      jobs={[exp(), exp({ id: "e2", status: "failed", code: "export_too_large" })]}
      downloadHref={(j) => `/dl/${j.id}`}
      onRetry={onRetry}
      moduleLabel={label}
    />,
  );
  const link = screen.getByRole("link", { name: "Download" });
  expect(link.getAttribute("href")).toBe("/dl/e1");
  expect(link.hasAttribute("download")).toBe(true);
  expect(screen.getByText("There are too many records to export.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ id: "e2" }));
});

test("export module filter", async () => {
  const user = userEvent.setup();
  render(
    <ExportHistory
      jobs={[exp(), exp({ id: "e3", module: "Deals", scope: view("Open Deals") })]}
      downloadHref={() => "/x"}
      onRetry={() => {}}
      moduleLabel={label}
    />,
  );
  const lines = () => screen.getAllByRole("row").length - 1;
  await user.click(screen.getByRole("button", { name: "Apply Filter" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Module" }), "Deals");
  expect(lines()).toBe(1);
  expect(screen.getByRole("cell", { name: "Deals" })).toBeTruthy();
  await user.selectOptions(screen.getByRole("combobox", { name: "Exported Time" }), "Today");
  expect(screen.getByText("No export matches the filter.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  expect(lines()).toBe(2);
});

test.each([
  ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-10T21:00:00Z"],
  ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10T08:00:00Z"],
  ["Pacific/Kiritimati", "2026-11-10T12:00:00Z", "2026-11-10T10:00:00Z"],
])("today begins at midnight of the person: %s at %s", async (timeZone, now, midnight) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try {
    const user = userEvent.setup();
    const before = new Date(Date.parse(midnight) - 60_000).toISOString();
    render(
      <FormatProvider format={{ ...DEFAULT_FORMAT, timeZone }}>
        <ExportHistory
          jobs={[
            exp({ createdAt: midnight }),
            exp({ id: "e4", createdAt: before, module: "Deals" }),
          ]}
          downloadHref={() => "/x"}
          onRetry={() => {}}
          moduleLabel={label}
        />
      </FormatProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Apply Filter" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Exported Time" }), "Today");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "Leads" })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("loading state displays skeleton", () => {
  const { container, unmount } = render(
    <ImportHistory
      jobs={[]}
      loading
      loadUndo={async () => ({ imported: 0, related: [], fingerprint: "none" })}
      onUndo={async () => {}}
      canUndo={() => true}
      moduleLabel={label}
    />,
  );
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.getByText("Loading")).toBeTruthy();
  expect(container.querySelector(".crm-skeleton")).toBeNull();
  unmount();

  render(
    <ExportHistory
      jobs={[]}
      loading
      downloadHref={() => "/x"}
      onRetry={() => {}}
      moduleLabel={label}
    />,
  );
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.getByText("Loading")).toBeTruthy();
});

test("history counts each row once: a fully failed job shows skipped and failed separately", () => {
  renderImports([
    imp({
      id: "f",
      status: "failed",
      counts: { created: 0, updated: 0, skipped: 2, errors: 9 },
      undoable: false,
    }),
  ]);
  const cells = within(screen.getAllByRole("row")[1] as HTMLElement)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
  expect(cells.slice(4, 8)).toEqual(["0", "0", "2", "9"]);
});

test("an export without its file says why and can be run again, a running one has no action", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  const props = { downloadHref: () => "/x", onRetry, moduleLabel: label };
  const { unmount } = render(
    <ExportHistory
      {...props}
      jobs={[
        exp({ id: "a", file: "dropped" }),
        exp({ id: "f", file: "expired" }),
        exp({ id: "b", file: "missing" }),
        exp({ id: "c", file: "erased" }),
        exp({ id: "d", status: "running", file: "none" }),
        exp({ id: "e", status: "failed", file: "none", code: "interrupted" }),
      ]}
    />,
  );
  expect(screen.queryByRole("link", { name: "Download" })).toBeNull();
  expect(screen.getByText("The file was removed to make room for newer exports.")).toBeTruthy();
  expect(screen.getByText("The download link has expired.")).toBeTruthy();
  expect(screen.getByText("The file is no longer on the server.")).toBeTruthy();
  expect(screen.getByText(/because records were permanently deleted/)).toBeTruthy();
  expect(screen.getByText(/The server stopped while this was running/)).toBeTruthy();
  const running = screen.getByText("Running").closest("tr") as HTMLElement;
  expect(within(running).queryByRole("button")).toBeNull();
  await user.click(screen.getAllByRole("button", { name: "Export again" })[0] as HTMLElement);
  expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  unmount();
  render(<ExportHistory {...props} canExport={() => false} jobs={[exp()]} />);
  expect(screen.queryByRole("link", { name: "Download" })).toBeNull();
});

test("an interrupted import says so, a running one offers nothing yet", async () => {
  const user = userEvent.setup();
  const counts = { created: 0, updated: 0, skipped: 0, errors: 0 };
  renderImports([
    imp({ id: "r", status: "running", counts, undoable: false, rows: [] }),
    imp({ id: "x", status: "failed", code: "interrupted", counts, undoable: false, rows: [] }),
  ]);
  const running = screen.getByText("Running").closest("tr") as HTMLElement;
  expect(within(running).queryByRole("button")).toBeNull();
  expect(screen.getByText(/The server stopped while this was running/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "View Details" }));
  expect(
    within(await screen.findByRole("dialog")).getByText(/The server stopped while this/),
  ).toBeTruthy();
});

test("the import tab lists the modules the viewer may import into", async () => {
  const user = userEvent.setup();
  render(
    <ImportHistory
      jobs={[]}
      loadUndo={async () => ({ imported: 0, related: [], fingerprint: "none" })}
      onUndo={async () => {}}
      canUndo={() => true}
      moduleLabel={label}
      importHref={(module) => `/import/${module}`}
      canImport={(module) => module === "Contacts"}
    />,
  );
  expect(screen.getByRole("tab", { name: "Import" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("link")).toBeNull();
  const source = screen.getByRole("button", { name: "Other CRM" });
  expect(source.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  await user.click(source);
  expect(source.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/import/Contacts",
  ]);
});
