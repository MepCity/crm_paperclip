import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { quotesScreenDefinition } from "@/modules/quotes/definition";
import { salesOrdersScreenDefinition } from "@/modules/sales-orders/definition";
import { render } from "@/test/render";
import { InventoryRecordPrint } from "./inventory-record-print";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
afterEach(cleanup);

test("the document names the organisation, account, contact and the whole address", () => {
  render(
    <InventoryRecordPrint
      orgSlug="print"
      orgName="Development CRM"
      definition={quotesScreenDefinition}
      orgFormat={{ ...DEFAULT_FORMAT, locale: "tr-TR" }}
      record={{
        id: "quote-1",
        fields: {
          Subject: "Printed quote",
          Account_Name: { module: "Accounts", id: "a", name: "Buyer Ltd" },
          Contact_Name: { module: "Contacts", id: "c", name: "Ada Buyer" },
          Billing_Flat_House_No_Building_Apartment_Name: "Flat 7",
          Billing_Street: "Main Street",
          Billing_City: "Ankara",
          Billing_Country: "Turkey",
          Quoted_Items: [{ Product_Name: { id: "p", name: "Widget" }, Quantity: 1.5 }],
        },
      }}
    />,
  );
  for (const text of ["Development CRM", "Buyer Ltd", "Ada Buyer", "Flat 7", "Main Street", "1,5"])
    expect(screen.getByText(text, { exact: false })).toBeDefined();
});

test("the document is labelled in the reader's language", () => {
  render(
    <LanguageProvider language="tr">
      <InventoryRecordPrint
        orgSlug="print"
        orgName="Development CRM"
        definition={quotesScreenDefinition}
        orgFormat={DEFAULT_FORMAT}
        record={{ id: "quote-1", fields: { Subject: "Printed quote" } }}
      />
    </LanguageProvider>,
  );
  for (const text of ["Fatura adresi girilmemiş", "Teslimat adresi girilmemiş", "Genel Toplam"])
    expect(screen.getByText(text, { exact: false })).toBeDefined();
  expect(document.querySelector(".print-page__module")?.textContent).toBe("Teklif");
  expect(screen.queryByText(/^Quote$|Billing|Shipping|Sub Total/)).toBeNull();
});

test("an order prints in the home currency and lists the discount before the tax", () => {
  render(
    <InventoryRecordPrint
      orgSlug="print"
      orgName="Development CRM"
      definition={salesOrdersScreenDefinition()}
      orgFormat={{
        ...DEFAULT_FORMAT,
        homeCurrency: "EUR",
        currencies: {
          EUR: {
            symbol: "€",
            prefixSymbol: true,
            decimalPlaces: 2,
            isActive: true,
            exchangeRate: 1,
          },
        },
      }}
      record={{
        id: "order-1",
        fields: { Subject: "Order", Sub_Total: 100, Discount: 10, Tax: 18, Grand_Total: 108 },
      }}
    />,
  );
  const totals = [...document.querySelectorAll(".print-page__totals-table tr")].map(
    (row) => row.textContent ?? "",
  );
  expect(totals.map((row) => row.replace(/[^A-Za-z ]/g, ""))).toEqual([
    "Sub Total",
    "Discount",
    "Tax",
    "Grand Total",
  ]);
  for (const row of totals) expect(row).toContain("€");
});
