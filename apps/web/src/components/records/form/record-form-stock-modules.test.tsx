import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

let counter = 0;
afterEach(cleanup);

function services() {
  const ctx = {
    orgId: `stock-form-${++counter}`,
    orgSlug: "stock-form",
    orgName: "Stock Form",
    userId: "u",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx);
  return { fixture, service: createClientRecordService(fixture, { listUsers: async () => [] }) };
}

function form(
  service: ReturnType<typeof services>["service"],
  module: string,
  createPrefill?: RecordInput,
  recordId?: string,
) {
  const definition = resolveModuleScreenByApiName(module);
  if (!definition) throw new Error(`Missing screen of ${module}`);
  const navigate = vi.fn();
  render(
    <ApiProvider orgSlug="stock-form" service={service}>
      <RecordFormScreen
        recordId={recordId}
        config={{
          module,
          rules: definition.form.rules,
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
          navigate,
          ...(createPrefill ? { createPrefill } : {}),
        }}
        currentUserId="u"
      />
    </ApiProvider>,
  );
  return navigate;
}

const field = (name: string) => screen.findByRole<HTMLInputElement>("textbox", { name });
const product = async (fixture: ReturnType<typeof services>["fixture"]) =>
  (await fixture.create("Products", { Product_Name: "Zinc Pipe", Unit_Price: 100 })).id;

test("the ranges of a price book appear with a pricing model and are checked before saving", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  const navigate = form(service, "Price_Books");
  await user.type(await field("Price Book Name"), "Bulk");
  expect(screen.queryByRole("table", { name: "Pricing Details" })).toBeNull();

  await user.click(screen.getByRole("button", { name: /Pricing Model/ }));
  await user.click(await screen.findByRole("option", { name: "Flat" }));
  await user.type(await field("From Range 1"), "1");
  await user.type(await field("To Range 1"), "10");
  await user.type(await field("Discount (%) 1"), "0");
  expect(screen.queryByRole("button", { name: "Remove range 1" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add" }));
  await user.type(await field("From Range 2"), "12");
  await user.type(await field("To Range 2"), "20");
  await user.type(await field("Discount (%) 2"), "5");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("There is a gap before this range. Start at 11.")).toBeTruthy();

  await user.clear(await field("From Range 2"));
  await user.type(await field("From Range 2"), "11");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  const id = String(navigate.mock.calls[0]?.[0]).replace("detail:", "");
  expect((await fixture.get("Price_Books", id)).fields.Pricing_Details).toMatchObject([
    { From_Range: 1, To_Range: 10, Discount: 0 },
    { From_Range: 11, To_Range: 20, Discount: 5 },
  ]);
}, 30_000);

test("a price book gives the unit price of a line, which then follows the quantity", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await product(fixture);
  await fixture.create("Price_Books", {
    Price_Book_Name: "Bulk",
    Active: true,
    Pricing_Model: "Flat",
    Pricing_Details: [
      { From_Range: 1, To_Range: 10, Discount: 10 },
      { From_Range: 11, To_Range: 20, Discount: 50 },
    ],
  } as RecordInput);
  form(service, "Sales_Orders");
  await user.click(await screen.findByRole("button", { name: "Add row" }));
  await user.type(await field("Product Name 1"), "zinc");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  await user.click(await screen.findByRole("button", { name: "Choose Price Book 1" }));
  await user.type(await screen.findByRole("searchbox", { name: "Search price books" }), "bulk");
  await user.click(await screen.findByRole("button", { name: /^Bulk/ }));
  const price = await field("List Price 1");
  await waitFor(() => expect(price.value).toBe("90"));
  await user.clear(await field("Quantity 1"));
  await user.type(await field("Quantity 1"), "12");
  await waitFor(() => expect(price.value).toBe("50"));
  // A typed price is the user's own: the book leaves the line.
  await user.clear(price);
  await user.type(price, "70");
  await user.type(await field("Quantity 1"), "0");
  expect(price.value).toBe("70");
  expect(screen.queryByText("Bulk")).toBeNull();
}, 30_000);

test("a price book that no longer prices the line leaves it when the quantity changes", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await product(fixture);
  await fixture.create("Price_Books", {
    Price_Book_Name: "Bulk",
    Active: true,
    Pricing_Model: "Flat",
    Pricing_Details: [{ From_Range: 1, To_Range: 100, Discount: 10 }],
  } as RecordInput);
  let active = true;
  const changing = {
    ...service,
    priceBooksOf: async (id: string) => {
      const offer = (await service.priceBooksOf?.(id)) ?? { listPrice: null, books: [] };
      return active ? offer : { ...offer, books: [] };
    },
  };
  form(changing, "Sales_Orders");
  await user.click(await screen.findByRole("button", { name: "Add row" }));
  await user.type(await field("Product Name 1"), "zinc");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  await user.click(await screen.findByRole("button", { name: "Choose Price Book 1" }));
  await user.click(await screen.findByRole("button", { name: /^Bulk/ }));
  await waitFor(async () => expect((await field("List Price 1")).value).toBe("90"));
  expect(screen.getByText("Bulk")).toBeTruthy();
  active = false;
  await user.type(await field("Quantity 1"), "2");
  await waitFor(() => expect(screen.queryByText("Bulk")).toBeNull());
  expect((await field("List Price 1")).value).toBe("90");
}, 30_000);

test("a sales order opened from a quote takes over what the quote has", async () => {
  const { fixture, service } = services();
  const Product_Name = { module: "Products", id: await product(fixture) };
  const account = await fixture.create("Accounts", { Account_Name: "Buyer" });
  const quote = await fixture.create("Quotes", {
    Subject: "Agreed",
    Account_Name: { module: "Accounts", id: account.id },
    Billing_City: "Ankara",
    Adjustment: 5,
    Quoted_Items: [{ Product_Name, Quantity: 2, List_Price: 40 }],
  } as RecordInput);
  form(service, "Sales_Orders", {
    Quote_Name: { module: "Quotes", id: quote.id, name: "Agreed" },
    Customer_No: "C-1",
  });
  await waitFor(async () => expect((await field("Subject")).value).toBe("Agreed"));
  expect((await field("Customer No.")).value).toBe("C-1");
  expect((await field("Quantity 1")).value).toBe("2");
  await waitFor(() =>
    expect(document.querySelector('[data-total="grand"]')?.textContent).toMatch(/^85/),
  );
  expect(screen.getByDisplayValue("Ankara")).toBeTruthy();
}, 30_000);

test("an account without a city does not blank the typed one", async () => {
  const { fixture, service } = services();
  const account = await fixture.create("Accounts", {
    Account_Name: "Buyer",
    Billing_Street: "Main",
  });
  form(service, "Quotes", {
    Account_Name: { module: "Accounts", id: account.id, name: "Buyer" },
    Billing_City: "Izmir",
  });
  expect(await screen.findByDisplayValue("Main")).toBeTruthy();
  expect(screen.getByDisplayValue("Izmir")).toBeTruthy();
}, 30_000);

const reference = (module: string, id: string, name: string) => ({ module, id, name });
const shown = (city: string) => screen.queryByDisplayValue(city);

/** Chooses the only record a lookup window offers for a search. */
async function choose(user: ReturnType<typeof userEvent.setup>, label: string, name: string) {
  await user.click(await screen.findByRole("button", { name: `Open ${label} lookup` }));
  const dialog = await screen.findByRole("dialog");
  await user.click(await within(dialog).findByRole("row", { name: new RegExp(name) }));
  const done = within(dialog).queryByRole("button", { name: "Done" });
  if (done) await user.click(done);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

test("on an order an account keeps a typed address; a contact replaces all of it", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await fixture.create("Accounts", {
    Account_Name: "Zz Buyer",
    Billing_Street: "Account Street",
    Billing_City: "Bursa",
  });
  await fixture.create("Contacts", { Last_Name: "Zz Person", Mailing_Street: "Contact Street" });
  await fixture.create("Contacts", { Last_Name: "Zz Nowhere" });
  form(service, "Sales_Orders", { Billing_City: "Izmir" });
  await choose(user, "Account Name", "Zz Buyer");
  await waitFor(() => expect(shown("Account Street")).toBeTruthy());
  expect(shown("Izmir")).toBeTruthy();
  await choose(user, "Contact Name", "Zz Person");
  await waitFor(() => expect(shown("Contact Street")).toBeTruthy());
  // No city of the replaced address stays beside the street of the new one.
  expect(shown("Izmir")).toBeNull();
  await choose(user, "Contact Name", "Zz Nowhere");
  await waitFor(() => expect(shown("Zz Nowhere")).toBeTruthy());
  expect(shown("Contact Street")).toBeTruthy();
}, 60_000);

test("choosing a quote replaces the lines and clears a deal the quote does not have", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  const Product_Name = { module: "Products", id: await product(fixture) };
  const account = await fixture.create("Accounts", { Account_Name: "Zz Buyer" });
  const deal = await fixture.create("Deals", {
    Deal_Name: "Zz Deal",
    Stage: "Qualification",
    Closing_Date: "2027-01-01",
    Account_Name: { module: "Accounts", id: account.id },
  });
  await fixture.create("Quotes", {
    Subject: "Zz Agreed",
    Account_Name: { module: "Accounts", id: account.id },
    Quoted_Items: [{ Product_Name, Quantity: 2, List_Price: 40 }],
  } as RecordInput);
  form(service, "Sales_Orders", {
    Subject: "Typed",
    Deal_Name: reference("Deals", deal.id, "Zz Deal"),
  });
  expect(await screen.findByDisplayValue("Zz Deal")).toBeTruthy();
  await choose(user, "Quote Name", "Zz Agreed");
  await waitFor(async () => expect((await field("Quantity 1")).value).toBe("2"));
  expect((await field("Subject")).value).toBe("Zz Agreed");
  expect(shown("Zz Deal")).toBeNull();
}, 60_000);

test("a chosen record that cannot be read says so, until another choice", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await fixture.create("Accounts", { Account_Name: "Zz Buyer", Billing_City: "Bursa" });
  const get = service.get.bind(service);
  let broken = true;
  const failing = {
    ...service,
    get: (...args: Parameters<typeof get>) =>
      broken && args[0] === "Accounts" ? Promise.reject(new Error("offline")) : get(...args),
  };
  form(failing, "Sales_Orders");
  await choose(user, "Account Name", "Zz Buyer");
  expect((await screen.findByRole("alert")).textContent).toContain("Account Name");
  expect(shown("Bursa")).toBeNull();
  broken = false;
  await choose(user, "Account Name", "Zz Buyer");
  await waitFor(() => expect(shown("Bursa")).toBeTruthy());
  expect(screen.queryByRole("alert")).toBeNull();
}, 60_000);

test("while the tax rates load a taxed line has its tax but no total", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await fixture.saveTaxes?.([
    { name: "Sales Tax", percentage: 0 },
    { name: "Vat", percentage: 20 },
  ]);
  await fixture.create("Products", {
    Product_Name: "Zinc Pipe",
    Unit_Price: 100,
    Taxable: true,
    Tax: ["Vat"],
  } as RecordInput);
  let answer: () => void = () => {};
  let fail = true;
  const slow = {
    ...service,
    listTaxes: async () => {
      if (fail) {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        throw new Error("offline");
      }
      return (await service.listTaxes?.()) ?? [];
    },
  };
  form(slow, "Sales_Orders");
  await user.click(await screen.findByRole("button", { name: "Add row" }));
  await user.type(await field("Product Name 1"), "zinc");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  const grand = () => document.querySelector('[data-total="grand"]')?.textContent;
  await waitFor(async () => expect((await field("List Price 1")).value).toBe("100"));
  expect(grand()).not.toMatch(/\d/);
  answer();
  expect(await screen.findByText(/Taxes could not be loaded/)).toBeTruthy();
  expect(grand()).not.toMatch(/\d/);
  fail = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(grand()).toMatch(/^120/));
}, 60_000);

test("a new product starts with what the organization set, and with no unit it removed", async () => {
  const { service } = services();
  const changed = {
    ...service,
    getModule: async (...args: Parameters<typeof service.getModule>) => {
      const metadata = await service.getModule(...args);
      return {
        ...metadata,
        fields: metadata.fields.map((item) =>
          item.apiName === "Taxable"
            ? { ...item, defaultValue: false }
            : item.apiName === "Usage_Unit"
              ? {
                  ...item,
                  picklist: item.picklist?.filter(({ storedValue }) => storedValue !== "Box"),
                }
              : item,
        ),
      };
    },
  };
  form(service, "Products");
  expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: "Taxable" })).checked).toBe(
    true,
  );
  expect(screen.getByRole("button", { name: /Usage Unit/ }).textContent).toContain("Box");
  cleanup();
  form(changed, "Products");
  expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: "Taxable" })).checked).toBe(
    false,
  );
  expect(screen.getByRole("button", { name: /Usage Unit/ }).textContent).not.toContain("Box");
});

test("an empty starter line needs a product but does not create row errors or get saved", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  await product(fixture);
  const account = await fixture.create("Accounts", { Account_Name: "Order Account" });
  const navigate = form(service, "Quotes", {
    Subject: "Pipe order",
    Account_Name: { module: "Accounts", id: account.id, name: "Order Account" },
  });
  await screen.findByRole("heading", { name: "Order Information" });
  const table = screen.getByRole("table", { name: "Quoted Items" });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(within(table).getByRole("textbox", { name: "Quantity 1" })).toHaveProperty("value", "");
  const save = screen.getByRole("button", { name: "Save" });
  await user.click(save);
  expect(await screen.findByText("Add at least one line item.")).toBeTruthy();
  expect(within(table).queryByRole("alert")).toBeNull();
  expect(navigate).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Add row" }));
  await user.type(await field("Quantity 2"), "2");
  await user.click(save);
  const productTwo = await field("Product Name 2");
  expect(productTwo.getAttribute("aria-invalid")).toBe("true");
  expect((await field("Product Name 1")).getAttribute("aria-invalid")).toBeNull();

  await user.type(productTwo, "zinc");
  await user.click(await screen.findByRole("button", { name: "Zinc Pipe" }));
  await user.click(save);
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  const id = String(navigate.mock.calls[0]?.[0]).replace("detail:", "");
  expect((await fixture.get("Quotes", id)).fields.Quoted_Items).toMatchObject([
    { Quantity: 2, Product_Name: { name: "Zinc Pipe" } },
  ]);
});

test("a previously stored large line value does not block a change to the document", async () => {
  const user = userEvent.setup();
  const { fixture, service } = services();
  const account = await fixture.create("Accounts", { Account_Name: "Order Account" });
  const productId = await product(fixture);
  const quote = await fixture.create("Quotes", {
    Subject: "Pipe order",
    Account_Name: { module: "Accounts", id: account.id },
    Quoted_Items: [
      { Product_Name: { module: "Products", id: productId }, Quantity: 1, List_Price: 30 },
    ],
  });
  const previous = "1000000000000000100";
  // Simulate a line saved before the number checks while keeping the normal write path.
  const read = service.get;
  vi.spyOn(service, "get").mockImplementation(async (module, id) => {
    const record = await read(module, id);
    if (module !== "Quotes" || id !== quote.id) return record;
    const lines = record.fields.Quoted_Items as RecordInput[];
    return {
      ...record,
      fields: {
        ...record.fields,
        Quoted_Items: lines.map((line) => ({ ...line, List_Price: Number(previous) })),
      },
    };
  });
  const update = vi.spyOn(service, "update");
  const navigate = form(service, "Quotes", undefined, quote.id);
  const price = await field("List Price 1");
  expect(price.value).toBe(previous);
  const subject = await field("Subject");
  await user.type(subject, " updated");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalled(), { timeout: 3000 });
  expect(update.mock.calls[0]?.[2]).toEqual({ Subject: "Pipe order updated" });

  cleanup();
  form(service, "Quotes", undefined, quote.id);
  const changed = await field("List Price 1");
  await user.clear(changed);
  await user.type(changed, "1000000000000000300");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(changed.getAttribute("aria-invalid")).toBe("true");
  expect(update).toHaveBeenCalledTimes(1);
});
