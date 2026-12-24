import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { describeRecordServiceContract } from "./contract-suite";
import {
  invoicesRecordServiceContractModule,
  productsRecordServiceContractModule,
  quotesRecordServiceContractModule,
} from "./contract-suite-module";
import { createFixtureRecordService } from "./fixture";
import { computeLineItemTotals, productLineDefaults } from "./line-items";
import { organisationTaxes } from "./tax";

const make = () =>
  createFixtureRecordService(
    {
      orgId: randomUUID(),
      orgSlug: "quotes-test",
      orgName: "Synthetic organization",
      userId: "test-user",
      role: "admin",
    },
    { now: () => new Date("2026-11-04T12:00:00Z") },
  );

/** An organisation that set its own rate: until then Vat is 0 %. */
const makeTaxed = async () => {
  const service = make();
  await service.saveTaxes([
    { name: "Sales Tax", percentage: 0 },
    { name: "Vat", percentage: 20 },
  ]);
  return service;
};

for (const definition of [
  productsRecordServiceContractModule,
  quotesRecordServiceContractModule,
  invoicesRecordServiceContractModule,
])
  describeRecordServiceContract(
    `${definition.apiName} fixture`,
    createFixtureRecordService,
    definition,
  );

const product = { module: "Products", id: "310000000000000001" };
const vat = { name: "Vat", percentage: 20 };

describe("computeLineItemTotals", () => {
  it("computes amount and percent discounts, line taxes and header totals", () => {
    const totals = computeLineItemTotals(
      [
        { Product_Name: product, Quantity: 3, List_Price: 33.33, Discount: 9.99, Line_Tax: [vat] },
        { Product_Name: product, Quantity: 1, List_Price: 100, Discount_Percentage: 15 },
      ],
      { Discount: 10, Header_Tax: [{ name: "Vat", percentage: 20 }], Adjustment: -5 },
    );
    expect(totals.lines[0]).toMatchObject({
      Total: 99.99,
      Discount: 9.99,
      Total_After_Discount: 90,
      Tax: 18,
      Net_Total: 108,
    });
    expect(totals.lines[1]).toMatchObject({
      Discount: 15,
      Total_After_Discount: 85,
      Net_Total: 85,
    });
    expect(totals.Sub_Total).toBe(193);
    expect(totals.Tax).toBe(36.6); // (193 - 10) * 20 %
    expect(totals.Grand_Total).toBe(214.6); // 193 - 10 + 36.6 - 5
  });
  it("refuses an adjustment that takes the grand total below zero", () => {
    const line = { Product_Name: product, Quantity: 1, List_Price: 100 };
    expect(computeLineItemTotals([line], { Adjustment: -100 }).Grand_Total).toBe(0);
    expect(() => computeLineItemTotals([line], { Adjustment: -100.01 })).toThrow(
      expect.objectContaining({
        fieldErrors: {
          Adjustment: ["The grand total cannot be below zero. Lower the negative adjustment."],
        },
      }),
    );
  });
  it("rounds at each step and sums several line taxes", () => {
    const totals = computeLineItemTotals([
      {
        Product_Name: product,
        Quantity: 1.5,
        List_Price: 0.99,
        Line_Tax: [vat, { name: "Sales Tax", percentage: 0 }],
      },
    ]);
    expect(totals.lines[0]?.Total).toBe(1.49); // 1.485 rounds up
    expect(totals.lines[0]?.Line_Tax.map((tax) => tax.value)).toEqual([0.3, 0]);
    expect(totals.lines[0]?.Net_Total).toBe(1.79);
  });
  it("keeps a percent discount when the quantity changes", () => {
    const row = { Product_Name: product, List_Price: 10, Discount_Percentage: 50 };
    expect(computeLineItemTotals([{ ...row, Quantity: 2 }]).lines[0]?.Discount).toBe(10);
    expect(computeLineItemTotals([{ ...row, Quantity: 4 }]).lines[0]?.Discount).toBe(20);
  });
  it.each([
    [{ Quantity: 0, List_Price: 1 }, "Quoted_Items[0].Quantity"],
    [{ Quantity: 1.0123456789, List_Price: 1 }, "Quoted_Items[0].Quantity"],
    [{ Quantity: 1, List_Price: -1 }, "Quoted_Items[0].List_Price"],
    [{ Quantity: 1, List_Price: 5, Discount: 6 }, "Quoted_Items[0].Discount"],
    [
      { Quantity: 1, List_Price: 5, Discount_Percentage: 101 },
      "Quoted_Items[0].Discount_Percentage",
    ],
  ])("rejects out-of-bounds row %j", (row, key) => {
    try {
      computeLineItemTotals([{ Product_Name: product, ...row }]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect(Object.keys((error as ValidationError).fieldErrors ?? {})).toContain(key);
    }
  });
  it("rejects a header discount above the sub total and bad row counts", () => {
    const line = { Product_Name: product, Quantity: 1, List_Price: 10 };
    expect(() => computeLineItemTotals([line], { Discount: 11 })).toThrow(ValidationError);
    expect(() => computeLineItemTotals([])).toThrow(ValidationError);
    expect(() => computeLineItemTotals(Array(201).fill(line))).toThrow(ValidationError);
  });
  it("fills line defaults from a product", () => {
    const row = productLineDefaults(
      {
        id: "p1",
        Product_Name: "P",
        Unit_Price: 12,
        Taxable: true,
        Tax: ["Vat"],
        Description: "d",
      },
      { Quantity: 5, Discount: 1 },
      [vat],
    );
    expect(row).toMatchObject({ List_Price: 12, Quantity: 5, Discount: 1, Description: "d" });
    expect(row.Line_Tax).toEqual([{ name: "Vat", percentage: 20 }]);
    expect(productLineDefaults({ id: "p", Product_Name: "P", Taxable: false }).Line_Tax).toEqual(
      [],
    );
  });
  it("starts every organisation with both taxes at 0 %", () => {
    expect(organisationTaxes).toEqual([
      { name: "Sales Tax", percentage: 0 },
      { name: "Vat", percentage: 0 },
    ]);
  });
});

describe("Quotes and Invoices", () => {
  it("seeds 30/40/30 records", async () => {
    const service = make();
    expect(await service.count("Products", { viewId: "all-products" })).toBe(30);
    expect(await service.count("Quotes", { viewId: "all-quotes" })).toBe(40);
    expect(await service.count("Invoices", { viewId: "all-invoices" })).toBe(30);
  });
  it("recomputes formulas on create, ignores client formulas, assigns row ids", async () => {
    const service = await makeTaxed();
    const created = await service.create("Quotes", {
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Subject: "Q",
      Sub_Total: 999,
      Grand_Total: 999,
      Quoted_Items: [
        {
          Product_Name: product,
          Quantity: 2,
          List_Price: 50,
          Total: 1,
          Net_Total: 1,
          Line_Tax: [vat],
        },
      ],
    });
    const rows = created.fields.Quoted_Items as unknown as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ Sequence_Number: 1, Total: 100, Tax: 20, Net_Total: 120 });
    expect(typeof rows[0]?.id).toBe("string");
    expect(created.fields.Sub_Total).toBe(120);
    expect(created.fields.Grand_Total).toBe(120);
    expect(created.fields.Quote_Number).toBeTruthy();
    const updated = await service.update("Quotes", created.id, { Adjustment: 5, Discount: 20 });
    expect(updated.fields.Grand_Total).toBe(105);
    const replaced = await service.update("Quotes", created.id, {
      Discount: 0,
      Quoted_Items: [{ Product_Name: product, Quantity: 1, List_Price: 10 }],
    });
    expect((replaced.fields.Quoted_Items as unknown[]).length).toBe(1);
  });
  it("gives a line sent with only the product id its product's name", async () => {
    const service = make();
    const stored = await service.get("Products", product.id);
    const created = await service.create("Quotes", {
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Subject: "Named line",
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 1, List_Price: 5 },
      ],
    });
    const rows = created.fields.Quoted_Items as unknown as { Product_Name: { name?: string } }[];
    expect(rows[0]?.Product_Name.name).toBe(stored.fields.Product_Name);
    expect(typeof rows[0]?.Product_Name.name).toBe("string");
  });
  it("accepts a product named by its id alone, but not one of another module", async () => {
    const service = make();
    const line = (Product_Name: { id: string; module?: string }) => ({
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Subject: "By id",
      Quoted_Items: [{ Product_Name, Quantity: 1, List_Price: 5 }],
    });
    const created = await service.create("Quotes", line({ id: product.id }));
    const rows = created.fields.Quoted_Items as unknown as { Product_Name: object }[];
    expect(rows[0]?.Product_Name).toMatchObject({ module: "Products", id: product.id });
    await expect(
      service.create("Quotes", line({ module: "Leads", id: product.id })),
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it("rejects missing lines, unknown products and unknown taxes", async () => {
    const service = make();
    await expect(
      service.create("Quotes", {
        Account_Name: { module: "Accounts", id: "500000000000000000" },
        Subject: "Q",
        Quoted_Items: [],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.create("Quotes", {
        Account_Name: { module: "Accounts", id: "500000000000000000" },
        Subject: "Q",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.create("Quotes", {
        Account_Name: { module: "Accounts", id: "500000000000000000" },
        Subject: "Q",
        Quoted_Items: [
          { Product_Name: { module: "Products", id: "nope" }, Quantity: 1, List_Price: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.create("Invoices", {
        Subject: "I",
        Invoiced_Items: [
          { Product_Name: product, Quantity: 1, List_Price: 1, Line_Tax: [{ name: "Nope" }] },
        ],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it("accepts only listed Products.Tax values", async () => {
    const service = make();
    await expect(
      service.create("Products", { Product_Name: "X", Tax: ["Vat"] }),
    ).resolves.toBeTruthy();
    await expect(
      service.create("Products", { Product_Name: "X", Tax: ["Nope"] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it("converts a quote to an invoice atomically and leaves the quote unchanged", async () => {
    const service = await makeTaxed();
    const created = await service.create("Quotes", {
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Subject: "Convertible",
      Description: "d",
      Discount: 10,
      Adjustment: 2,
      Quoted_Items: [{ Product_Name: product, Quantity: 2, List_Price: 50, Line_Tax: [vat] }],
    });
    const before = await service.get("Quotes", created.id);
    const invoiceCount = await service.count("Invoices", { viewId: "all-invoices" });
    const invoiceId = await service.convertQuoteToInvoice(created.id);
    const invoice = await service.get("Invoices", invoiceId);
    expect(await service.count("Invoices", { viewId: "all-invoices" })).toBe(invoiceCount + 1);
    expect(invoice.fields).toMatchObject({
      Subject: "Convertible",
      Description: "d",
      Status: "Created",
      Invoice_Date: "2026-11-04",
      Sub_Total: 120,
      Discount: 10,
      Adjustment: 2,
      Grand_Total: 112,
    });
    const quoteRows = before.fields.Quoted_Items as unknown as { id: string }[];
    const invoiceRows = invoice.fields.Invoiced_Items as unknown as {
      id: string;
      Net_Total: number;
    }[];
    expect(invoiceRows).toHaveLength(1);
    expect(invoiceRows[0]?.Net_Total).toBe(120);
    expect(invoiceRows[0]?.id).not.toBe(quoteRows[0]?.id);
    expect(await service.get("Quotes", created.id)).toEqual(before);
  });
  it("conversion keeps the document tax, percent discount and total", async () => {
    const service = await makeTaxed();
    const quote = await service.create("Quotes", {
      Subject: "Taxed",
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Discount_Percentage: 12.5,
      Header_Tax: ["Vat"],
      Adjustment: -0.37,
      Quoted_Items: [{ Product_Name: product, Quantity: 3, List_Price: 100 }],
    });
    const invoice = await service.get("Invoices", await service.convertQuoteToInvoice(quote.id));
    expect(invoice.fields).toMatchObject({
      Discount_Percentage: 12.5,
      Header_Tax: ["Vat"],
      Discount: 37.5,
      Tax: 52.5,
      Adjustment: -0.37,
      Grand_Total: 314.63,
    });
  });
  it("filters quotes by account and by contained product", async () => {
    const service = make();
    const byProduct = await service.list("Quotes", {
      viewId: "all-quotes",
      page: 1,
      perPage: 100,
      filters: {
        field: "Quoted_Items.Product_Name",
        comparator: "equal",
        value: "310000000000000000",
      },
    });
    expect(byProduct.records.length).toBeGreaterThan(0);
    for (const record of byProduct.records)
      expect(JSON.stringify(record.fields.Quoted_Items)).toContain("310000000000000000");
  }, 30_000);
  it("allows creating a quote or invoice without lines when allowEmptyLines is true", async () => {
    const service = make();
    const quote = await service.create(
      "Quotes",
      {
        Subject: "Imported Quote",
        Account_Name: { module: "Accounts", id: "500000000000000000" },
      },
      { allowEmptyLines: true },
    );
    expect(quote.fields.Subject).toBe("Imported Quote");
    expect(quote.fields.Quoted_Items).toEqual([]);
    expect(quote.fields.Sub_Total).toBe(0);
    expect(quote.fields.Grand_Total).toBe(0);

    const invoice = await service.create(
      "Invoices",
      {
        Account_Name: { module: "Accounts", id: "500000000000000000" },
        Subject: "Imported Invoice",
      },
      { allowEmptyLines: true },
    );
    expect(invoice.fields.Subject).toBe("Imported Invoice");
    expect(invoice.fields.Invoiced_Items).toEqual([]);
    expect(invoice.fields.Sub_Total).toBe(0);
    expect(invoice.fields.Grand_Total).toBe(0);
  });
});
