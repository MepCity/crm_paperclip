import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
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
) {
  const definition = resolveModuleScreenByApiName(module);
  if (!definition) throw new Error(`Missing screen of ${module}`);
  const navigate = vi.fn();
  render(
    <ApiProvider orgSlug="stock-form" service={service}>
      <RecordFormScreen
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
