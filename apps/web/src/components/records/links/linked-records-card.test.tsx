import type { FieldDefinition, ModuleMetadata, RecordData } from "@crm/core/records";
import { linkedRelatedColumnKey } from "@crm/core/records/related-list-ids";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { metadataRelatedLists } from "@/components/records/detail/metadata-related-lists";
import { RelatedCardsContainer } from "@/components/records/detail/related-cards-container";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { PrintContent } from "@/lib/records/print-content";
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
    const perPage = Number(url.searchParams.get("per_page"));
    const search = url.searchParams.get("search") ?? "";
    const rows = linked.filter((row) => String(row.fields.Product_Name).includes(search));
    return {
      records: rows.slice((page - 1) * perPage, page * perPage),
      total: rows.length,
      page,
      perPage,
      moreRecords: rows.length > page * perPage,
    };
  });
});
afterEach(cleanup);

function show(record: RecordData, printing = false) {
  render(
    <ApiProvider orgSlug="org" service={service}>
      <PrintContent.Provider value={printing}>
        <LinkedRecordsCard
          module="Contacts"
          related="Products"
          record={record}
          title="Products"
          targetId="related-list-products"
          recordPath={(id) => `/product/${id}`}
        />
      </PrintContent.Provider>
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

test("asks the server for the order of a column", async () => {
  const user = userEvent.setup();
  show({ id: "c-1", fields: {} });
  await screen.findByRole("link", { name: "Pump 0" });
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("link", { name: "Pump 10" });
  expect(screen.getByText("11 - 11")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Product Name column options" }));
  await user.click(await screen.findByRole("menuitem", { name: "Desc" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "org",
      "/crm/v2.2/Contacts/c-1/links/Products?page=1&per_page=10&sort_by=Product_Name&sort_order=desc",
    ),
  );
});

test("prints every linked record once, in large parts", async () => {
  linked = Array.from({ length: 205 }, (_, index) => ({
    id: `p-${index}`,
    fields: { Product_Name: `Pump ${index}` },
  }));
  const answer = api.getMockImplementation();
  api.mockImplementation(async (...args) => {
    const result = await answer?.(...args);
    // Somebody links another record between two parts: the rows move down.
    if (linked.length === 205) linked = [{ id: "new", fields: { Product_Name: "New" } }, ...linked];
    return result;
  });
  show({ id: "c-1", fields: {} }, true);
  await screen.findByText("Pump 204");
  const names = screen.getAllByText(/^Pump /).map((cell) => cell.textContent);
  expect(names).toEqual(Array.from({ length: 205 }, (_, index) => `Pump ${index}`));
  expect(screen.getByText("New")).toBeTruthy();
  // The number no longer fits, so all parts are read again.
  expect(api.mock.calls.map(([, path]) => path)).toEqual(
    [1, 2, 3, 1, 2, 3].map(
      (page) => `/crm/v2.2/Contacts/c-1/links/Products?page=${page}&per_page=100`,
    ),
  );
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

test("renders independent saved selections for linked lookups sharing a screen ID", async () => {
  const listed = {
    ...products,
    fields: [
      ...products.fields,
      ...(["Product_Code", "Description"].map((apiName) => ({
        ...products.fields[0],
        apiName,
        label: apiName,
        dataType: "text",
      })) as FieldDefinition[]),
    ],
  };
  const parent = {
    ...products,
    apiName: "Contacts",
    linkedLists: [
      { module: "Products", field: "Groups", label: "First group" },
      { module: "Products", field: "groups", label: "Second group" },
    ],
    relatedListColumns: {
      [linkedRelatedColumnKey("Products", "Groups")]: {
        module: "Products",
        fields: ["Product_Name", "Product_Code"],
      },
      [linkedRelatedColumnKey("Products", "groups")]: {
        module: "Products",
        fields: ["Product_Name", "Description"],
      },
    },
  };
  const definitions = metadataRelatedLists("Contacts", [], parent);
  expect(definitions.map(({ id }) => id)).toEqual([
    "linked-products-groups",
    "linked-products-groups",
  ]);
  render(
    <ApiProvider orgSlug="org" service={{ ...service, getModule: async () => listed }}>
      <RelatedCardsContainer
        relatedLists={definitions}
        context={{
          orgSlug: "org",
          module: "Contacts",
          parentMetadata: parent,
          record: { id: "c-1", fields: {} },
          recordPath: (_, id) => `/product/${id}`,
        }}
      />
    </ApiProvider>,
  );
  const first = within(screen.getByRole("region", { name: "First group" }));
  const second = within(screen.getByRole("region", { name: "Second group" }));
  const headers = async (card: typeof first) =>
    (await card.findAllByRole("columnheader")).map((header) => header.textContent);
  expect(await headers(first)).toEqual(["Product Name", "Product_Code", "Actions"]);
  expect(await headers(second)).toEqual(["Product Name", "Description", "Actions"]);
});
