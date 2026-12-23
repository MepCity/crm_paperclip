import type { ModuleMetadata, RecordData } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { LinkedRecordsCard } from "./linked-records-card";

const api = vi.fn();
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/fetch")>()),
  apiFetch: (...args: unknown[]) => api(...args),
}));

const products = {
  apiName: "Products",
  singularLabel: "Product",
  pluralLabel: "Products",
  businessCardFields: [],
  layout: [],
  fields: [{ apiName: "Product_Name", label: "Product Name", dataType: "text" }],
} as unknown as ModuleMetadata;
const service = {
  getModule: async () => products,
  listUsers: async () => [],
} as unknown as ClientRecordService;

let linked: RecordData[] = [];
beforeEach(() => {
  linked = Array.from({ length: 11 }, (_, index) => ({
    id: `p-${index}`,
    fields: { Product_Name: `Pump ${index}` },
  }));
  api.mockReset().mockImplementation(async (_org, path: string, options) => {
    const url = new URL(path, "http://test");
    if (options?.method === "DELETE") {
      linked = linked.filter((row) => !options.body.ids.includes(row.id));
      return null;
    }
    const page = Number(url.searchParams.get("page"));
    const search = url.searchParams.get("search") ?? "";
    const rows = linked.filter((row) => String(row.fields.Product_Name).includes(search));
    return {
      records: rows.slice((page - 1) * 10, page * 10),
      total: rows.length,
      page,
      perPage: 10,
      moreRecords: rows.length > page * 10,
    };
  });
});
afterEach(cleanup);

function show(record: RecordData) {
  render(
    <ApiProvider orgSlug="org" service={service}>
      <LinkedRecordsCard
        module="Contacts"
        related="Products"
        record={record}
        title="Products"
        targetId="related-list-products"
        recordPath={(id) => `/product/${id}`}
      />
    </ApiProvider>,
  );
}

test("pages, searches and removes linked records", async () => {
  const user = userEvent.setup();
  show({ id: "c-1", fields: {} });
  expect((await screen.findByRole("link", { name: "Pump 0" })).getAttribute("href")).toBe(
    "/product/p-0",
  );
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(await screen.findByRole("button", { name: "Remove Pump 10" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
  );
  // The emptied last page gives way to the one before it.
  await screen.findByRole("link", { name: "Pump 0" });
  expect(api).toHaveBeenCalledWith("org", "/crm/v2.2/Contacts/c-1/links/Products", {
    method: "DELETE",
    body: { ids: ["p-10"] },
  });
});

test("searches on the server", async () => {
  const user = userEvent.setup();
  show({ id: "c-1", fields: {} });
  await user.type(await screen.findByRole("textbox", { name: "Search Products" }), "Pump 10");
  await waitFor(() => expect(screen.queryByRole("link", { name: "Pump 0" })).toBeNull());
  expect(screen.getByRole("link", { name: "Pump 10" })).toBeTruthy();
});

test("offers no change to a member who can only read the record", async () => {
  show({ id: "c-1", fields: {}, $access: "read" });
  await screen.findByRole("link", { name: "Pump 0" });
  expect(screen.queryByRole("button", { name: "Add Products" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
});

test("shows the list that a field of another module makes", async () => {
  const user = userEvent.setup();
  render(
    <ApiProvider orgSlug="org" service={service}>
      <LinkedRecordsCard
        module="Contacts"
        related="Widgets"
        list="Widgets.Owners_Of"
        nameField="Product_Name"
        record={{ id: "c-1", fields: {}, $access: { edit: false } } as never}
        title="Products"
        targetId="related-list-widgets"
        recordPath={(id) => `/widget/${id}`}
      />
    </ApiProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Remove Pump 0" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
  );
  expect(api).toHaveBeenCalledWith("org", "/crm/v2.2/Contacts/c-1/links/Widgets.Owners_Of", {
    method: "DELETE",
    body: { ids: ["p-0"] },
  });
});
