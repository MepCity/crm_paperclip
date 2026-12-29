import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { PrintContent } from "@/lib/records/print-content";
import { render } from "@/test/render";
import { ConnectedRecordsCard } from "./connected-records-card";

const api = vi.fn();
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/fetch")>()),
  apiFetch: (...args: unknown[]) => api(...args),
}));
vi.mock("@/components/records/form/select-record-dialog", () => ({
  SelectRecordDialog: ({
    title,
    excludedIds,
    onDone,
    beforeSearch,
  }: {
    title: string;
    excludedIds: string[];
    onDone: (chosen: { id: string }[]) => void;
    beforeSearch?: React.ReactNode;
  }) => (
    <div role="dialog" aria-label={title} data-excluded={excludedIds.join()}>
      {beforeSearch}
      <button type="button" onClick={() => onDone([{ id: "d-2" }])}>
        Pick
      </button>
    </div>
  ),
}));

const row = (id: string, module: string, workflow: string | null) => ({
  id,
  module,
  name: `Record ${id}`,
  ownerId: null,
  connectedTime: "2026-12-20T10:00:00.000Z",
  workflow,
});
let rows: ReturnType<typeof row>[] = [];
let refuse = false;
beforeEach(() => {
  refuse = false;
  rows = [row("d-1", "Deals", null), row("q-1", "Quotes", "Orders")];
  api.mockReset().mockImplementation(async (_org, _path, options) => {
    if (options?.method && refuse) throw new Error("The record is locked.");
    if (options?.method === "POST")
      rows = [row(options.body.records[0].id, "Deals", null), ...rows];
    if (options?.method === "DELETE") rows = rows.filter(({ id }) => id !== options.body.record.id);
    return { records: rows, total: rows.length, page: 1, perPage: 10, moreRecords: false };
  });
});
afterEach(cleanup);

test("prints all pages of the connected records, each once", async () => {
  rows = Array.from({ length: 120 }, (_, index) => row(`d-${index}`, "Deals", null));
  api.mockImplementation(async (_org, path: string) => {
    const url = new URL(path, "http://test");
    const [page, perPage] = ["page", "per_page"].map((name) => Number(url.searchParams.get(name)));
    const from = ((page ?? 1) - 1) * (perPage ?? 1);
    const records = rows.slice(from, from + (perPage ?? 1));
    const result = {
      records,
      total: rows.length,
      moreRecords: from + records.length < rows.length,
    };
    // Somebody connects another record between two parts: the rows move down.
    if (rows.length === 120) rows = [row("new", "Deals", null), ...rows];
    return result;
  });
  render(
    <ApiProvider
      orgSlug="org"
      service={{ listUsers: async () => [] } as unknown as ClientRecordService}
    >
      <PrintContent.Provider value={true}>
        <ConnectedRecordsCard
          module="Contacts"
          record={{ id: "c-1", fields: {} }}
          title="Connected Records"
          targetId="connected"
          recordPath={(module, id) => `/${module}/${id}`}
        />
      </PrintContent.Provider>
    </ApiProvider>,
  );
  await screen.findByText("Record d-119");
  expect(screen.getAllByText(/^Record d-/)).toHaveLength(120);
  expect(screen.getByText("Record new")).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(4);
});

const show = (access?: "read") =>
  render(
    <ApiProvider
      orgSlug="org"
      service={{ listUsers: async () => [] } as unknown as ClientRecordService}
    >
      <ConnectedRecordsCard
        module="Contacts"
        record={{ id: "c-1", fields: {}, ...(access ? { $access: access } : {}) }}
        title="Connected Records"
        targetId="card"
        recordPath={(module, id) => `/${module}/${id}`}
      />
    </ApiProvider>,
  );

test("lists what is connected and adds a record of a searched module", async () => {
  const user = userEvent.setup();
  show();
  expect((await screen.findByRole("link", { name: "Record d-1" })).getAttribute("href")).toBe(
    "/Deals/d-1",
  );
  expect(screen.getByText("Workflow: Orders")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Add New" }));
  await user.type(await screen.findByRole("textbox", { name: "Search modules" }), "deal");
  expect(screen.queryByRole("button", { name: "Quotes" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Deals" }));
  const picker = await screen.findByRole("dialog", { name: "Connect Deals" });
  expect(picker.dataset.excluded).toBe("d-1");
  refuse = true;
  await user.click(within(picker).getByRole("button", { name: "Pick" }));
  await within(picker).findByText("The record is locked.");
  refuse = false;
  await user.click(within(picker).getByRole("button", { name: "Pick" }));
  await screen.findByRole("link", { name: "Record d-2" });
  expect(api).toHaveBeenCalledWith("org", "/crm/v2.1/Contacts/c-1/connected_records", {
    method: "POST",
    body: { records: [{ module: "Deals", id: "d-2" }] },
  });
});

test("removes only what was connected by hand", async () => {
  const user = userEvent.setup();
  show();
  await screen.findByRole("link", { name: "Record q-1" });
  expect(screen.queryByRole("button", { name: "Remove Record q-1" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove Record d-1" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
  );
  await waitFor(() => expect(screen.queryByRole("link", { name: "Record d-1" })).toBeNull());
});

test("only shows the list to who may not edit the record", async () => {
  show("read");
  await screen.findByRole("link", { name: "Record d-1" });
  expect(screen.queryByRole("button", { name: "Add New" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
});
