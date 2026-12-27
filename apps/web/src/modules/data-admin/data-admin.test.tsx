// @vitest-environment jsdom
import type { StorageReport } from "@crm/core/data-admin";
import type { AdminToolItem } from "@crm/core/data-admin/unused";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { AdminToolsScreen } from "./admin-tools-screen";
import { SampleDataScreen } from "./sample-data-screen";
import { StorageScreen } from "./storage-screen";

const actions = vi.hoisted(() => ({
  removeSamples: vi.fn(),
  searchUnused: vi.fn(),
  removeUnused: vi.fn(),
  readDeletions: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("./sample-actions", () => ({ removeSamples: actions.removeSamples }));
vi.mock("./tool-actions", () => actions);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
const user = userEvent.setup();

const none = { count: 0, bytes: 0 };
const report: StorageReport = {
  measuredAt: "2026-12-23T10:00:00.000Z",
  data: {
    count: 12,
    bytes: 3_000,
    bin: { count: 2, bytes: 500 },
    other: { count: 1, bytes: 100 },
    modules: [
      {
        module: "Leads",
        count: 10,
        bytes: 2_500,
        bin: none,
        owners: [
          { userId: "u1", count: 9, bytes: 2_300 },
          { userId: null, count: 1, bytes: 200 },
        ],
      },
      { module: "Accounts", count: 2, bytes: 500, bin: none, owners: [] },
    ],
  },
  files: { ...none, uses: [], bin: none, users: [] },
  mail: { ...none, users: [] },
};
const storage = (data: StorageReport, emptyBin = vi.fn()) => (
  <StorageScreen
    orgSlug="acme"
    report={data}
    users={{ u1: "Ayşe" }}
    tab="data"
    emptyBin={emptyBin}
  />
);

it("storage lists modules, finds one, and shows its users", async () => {
  render(storage(report));
  await user.click(screen.getByRole("button", { name: "Search modules" }));
  await user.type(screen.getByRole("searchbox", { name: "Search modules" }), "lea");
  expect(screen.queryByRole("button", { name: "Accounts" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Leads" }));
  expect(screen.getByRole("heading", { name: "Leads: usage by user" })).toBeDefined();
  expect(screen.getByText("Ayşe")).toBeDefined();
  expect(screen.getByText("No owner")).toBeDefined();
  await user.click(screen.getByRole("tab", { name: "File Storage" }));
  expect(screen.getAllByText("No data available.").length).toBeGreaterThan(0);
});

it("focuses the module search and restores the full table on Escape", async () => {
  render(storage(report));

  const search = within(screen.getByRole("columnheader", { name: /^Module/ })).getByRole("button", {
    name: "Search modules",
  });
  await user.click(search);
  const field = screen.getByRole("searchbox", { name: "Search modules" });
  expect(document.activeElement).toBe(field);
  await user.type(field, "accounts");
  expect(screen.queryByRole("button", { name: "Leads" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole("button", { name: "Leads" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Measure again" }));
  expect(router.refresh).toHaveBeenCalledOnce();
});

it("storage empties the recycle bin only after a question, and tells about a failure", async () => {
  const emptyBin = vi.fn().mockResolvedValue({ status: "error", message: "Not now." });
  render(storage(report, emptyBin));
  await user.click(screen.getByRole("button", { name: "Empty recycle bin" }));
  expect(emptyBin).not.toHaveBeenCalled();
  const dialog = screen.getByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Empty recycle bin" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Not now.");
  cleanup();
  render(storage({ ...report, data: { ...report.data, bin: none } }));
  expect(screen.getByRole("button", { name: "Empty recycle bin" }).hasAttribute("disabled")).toBe(
    true,
  );
});

it("sample data is removed after a count and a question, in Turkish", async () => {
  actions.removeSamples.mockResolvedValue({ status: "success", count: 7 });
  render(
    <LanguageProvider language="tr">
      <SampleDataScreen
        orgSlug="acme"
        modules={[{ module: "Leads", count: 7 }]}
        count={7}
        kept={2}
      />
    </LanguageProvider>,
  );
  expect(screen.getByText(/2 örnek kayıt değiştirildiği/)).toBeDefined();
  const table = screen.getByRole("table");
  const cancel = screen.getByRole("button", { name: "İptal" });
  expect(cancel.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Evet, Devam edin." }));
  expect(actions.removeSamples).not.toHaveBeenCalled();
  const dialog = screen.getByRole("alertdialog", { name: "7 örnek kayıt silinsin mi?" });
  await user.click(within(dialog).getByRole("button", { name: "Evet, Devam edin." }));
  expect((await screen.findByRole("status")).textContent).toBe("7 örnek kayıt kaldırıldı.");
});

it("sample data says when there is none", () => {
  render(<SampleDataScreen orgSlug="acme" modules={[]} count={0} kept={5} />);
  expect(screen.getByText("There is no sample data to remove.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Yes, Proceed" })).toBeNull();
});

const item = (id: string, name: string, more: Partial<AdminToolItem> = {}): AdminToolItem => ({
  id,
  name,
  module: "Leads",
  createdBy: "u1",
  modifiedBy: "u1",
  createdAt: "2026-01-01T00:00:00Z",
  modifiedAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
  status: "active",
  trigger: null,
  users: null,
  folder: null,
  blocked: null,
  ...more,
});
const tools = (names: React.ComponentProps<typeof AdminToolsScreen>["tools"]) => (
  <AdminToolsScreen
    orgSlug="acme"
    tools={names}
    users={[{ id: "u1", name: "Ayşe" }]}
    modules={["Leads"]}
  />
);

it("admin tools delete what was chosen, never what is in use", async () => {
  const items = [item("1", "Old"), item("2", "Busy", { blocked: "in_use" })];
  actions.searchUnused
    .mockResolvedValueOnce({ status: "success", items, names: { u1: "Ayşe" } })
    .mockResolvedValue({ status: "success", items: items.slice(1), names: { u1: "Ayşe" } });
  actions.removeUnused.mockResolvedValue({ status: "success", deleted: 1, kept: ["Late"] });
  const { container } = render(tools(["templates", "roles"]));
  const illustration = container.querySelector('svg[width="340"][aria-hidden="true"]');
  const intro = screen.getByText(/Admin tools help you filter/);
  expect(illustration?.compareDocumentPosition(intro)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await user.click(screen.getByRole("button", { name: "Get Started" }));
  await user.click(screen.getByRole("button", { name: "Show Result" }));
  const criteria = [{ field: "lastUsedAt", operator: "never", value: "" }];
  expect(actions.searchUnused).toHaveBeenCalledWith("acme", "templates", criteria);
  expect(await screen.findByText("2 items found")).toBeDefined();
  expect(screen.getByRole("checkbox", { name: "Select Busy" }).hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: "Select all that can be deleted" }));
  await user.click(screen.getByRole("button", { name: "Delete selected (1)" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete 1 item for good?" });
  await user.click(within(dialog).getByRole("button", { name: "Delete selected (1)" }));
  await waitFor(() =>
    expect(actions.removeUnused).toHaveBeenCalledWith("acme", "templates", criteria, ["1"]),
  );
  expect(await screen.findByText("1 item was deleted.")).toBeDefined();
  expect(screen.getByText(/in use: Late/)).toBeDefined();
  expect(screen.queryByText("Old")).toBeNull();
});

it("admin tools wait for complete criteria and forget the list when these change", async () => {
  actions.searchUnused.mockResolvedValue({ status: "success", items: [], names: {} });
  render(tools(["roles"]));
  await user.click(screen.getByRole("button", { name: "Get Started" }));
  await user.click(screen.getByRole("button", { name: "Show Result" }));
  expect(await screen.findByText("No item meets the criteria.")).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Add Criteria" }));
  expect(screen.queryByText("No item meets the criteria.")).toBeNull();
  expect(screen.getByRole("button", { name: "Show Result" }).hasAttribute("disabled")).toBe(true);
});

it("admin tools show the deletion history", async () => {
  actions.readDeletions.mockResolvedValue({
    status: "success",
    names: { u1: "Ayşe" },
    entries: [
      {
        id: "1",
        occurredAt: "2026-01-01T00:00:00Z",
        actorId: "u1",
        tool: "roles",
        module: null,
        name: "City",
      },
    ],
  });
  render(tools(["roles"]));
  await user.click(screen.getByRole("button", { name: "Get Started" }));
  await user.click(screen.getByRole("button", { name: "Deletion History" }));
  expect(await screen.findByText("City")).toBeDefined();
  expect(actions.readDeletions).toHaveBeenCalledWith("acme", { tool: null, from: null, to: null });
});
