import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFixtureRecordService } from "./fixture";
import { organisationTaxes, taxLabel } from "./tax";

const make = () =>
  createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "tax-rules",
    orgName: "Synthetic organization",
    userId: "test-user",
    role: "admin",
  });
/** An organisation that set its own rate: until then Vat is 0 %. */
const makeTaxed = async () => {
  const service = make();
  await service.saveTaxes([
    { name: "Sales Tax", percentage: 0 },
    { name: "Vat", percentage: 20 },
  ]);
  return service;
};
type Service = ReturnType<typeof make>;
type Line = Record<string, unknown> & { id: string };

const account = { module: "Accounts", id: "500000000000000000" };
const sales = { name: "Sales Tax" };
const vat = { name: "Vat" };

async function product(service: Service, Tax: string[], Taxable = true) {
  const { id } = await service.create("Products", {
    Product_Name: `P ${randomUUID()}`,
    Tax,
    Taxable,
  });
  return { module: "Products", id };
}
const line = (Product_Name: unknown, Line_Tax: unknown[] = [], more = {}) =>
  ({ Product_Name, Quantity: 2, List_Price: 50, Line_Tax, ...more }) as never;
const quote = (service: Service, rows: never[]) =>
  service.create("Quotes", { Subject: "Q", Account_Name: account, Quoted_Items: rows });
const rowsOf = (record: { fields: Record<string, unknown> }, field = "Quoted_Items") =>
  record.fields[field] as Line[];
const notOfProduct = (name: string, index = 0) => ({
  fieldErrors: {
    [`Quoted_Items[${index}].Line_Tax`]: [`${name} is not a tax of this product.`],
  },
});

/** A stored quote whose line carries Vat although its product no longer does. */
async function stored(service: Service) {
  const Product = await product(service, ["Vat"]);
  const record = await quote(service, [line(Product, [vat])]);
  await service.update("Products", Product.id, { Tax: [] });
  return { record, Product, rows: rowsOf(record) };
}

describe("taxes of a quote or invoice line", () => {
  it("accepts the product's taxes, two at once, with percent and amount discounts", async () => {
    const service = await makeTaxed();
    const both = await product(service, ["Sales Tax", "Vat"]);
    const record = await quote(service, [
      line(both, [sales, vat], { Quantity: 12.5, Discount_Percentage: 12.5 }),
      line(both, [vat], { Discount: 12.5 }),
    ]);
    expect(rowsOf(record).map((row) => row.Net_Total)).toEqual([656.24, 105]);
  });

  it("rejects a tax the product does not carry, or of a product that is not taxable", async () => {
    const service = await makeTaxed();
    const vatOnly = await product(service, ["Vat"]);
    await expect(quote(service, [line(vatOnly, [vat, sales])])).rejects.toMatchObject(
      notOfProduct("Sales Tax"),
    );
    const exempt = await product(service, ["Vat"], false);
    await expect(quote(service, [line(exempt, [vat])])).rejects.toMatchObject(notOfProduct("Vat"));
    await expect(
      service.create("Invoices", { Subject: "I", Invoiced_Items: [line(exempt, [vat])] }),
    ).rejects.toThrow();
  });

  it("keeps a stored line as it is through other edits, and lets its tax be removed", async () => {
    const service = await makeTaxed();
    const { record, rows } = await stored(service);
    const header = await service.update("Quotes", record.id, { Adjustment: 1 });
    expect(header.fields.Grand_Total).toBe(121);
    const requantified = await service.update("Quotes", record.id, {
      Quoted_Items: [{ ...rows[0], Quantity: 3 }] as never,
    });
    expect(rowsOf(requantified)[0]).toMatchObject({ Tax: 30, Net_Total: 180 });
    const removed = await service.update("Quotes", record.id, {
      Quoted_Items: [{ ...rows[0], Line_Tax: [] }] as never,
    });
    expect(rowsOf(removed)[0]?.Tax).toBe(0);
    await expect(
      service.update("Quotes", record.id, { Quoted_Items: rows as never }),
    ).rejects.toMatchObject(notOfProduct("Vat"));
  });

  it("checks a changed tax, a changed product and a new line", async () => {
    const service = await makeTaxed();
    const { record, Product, rows } = await stored(service);
    const save = (next: unknown[]) =>
      service.update("Quotes", record.id, { Quoted_Items: next as never });
    await expect(save([{ ...rows[0], Line_Tax: [vat, sales] }])).rejects.toThrow();
    const other = await product(service, ["Sales Tax"]);
    await expect(save([{ ...rows[0], Product_Name: other }])).rejects.toMatchObject(
      notOfProduct("Vat"),
    );
    await expect(save([rows[0], line(Product, [vat])])).rejects.toMatchObject(
      notOfProduct("Vat", 1),
    );
  });

  it("treats a removed product as having no taxes but keeps its stored line", async () => {
    const service = await makeTaxed();
    const Product = await product(service, ["Vat"]);
    const record = await quote(service, [line(Product, [vat])]);
    await service.delete("Products", [Product.id]);
    const rows = rowsOf(record);
    const kept = await service.update("Quotes", record.id, { Quoted_Items: rows as never });
    expect(kept.fields.Grand_Total).toBe(120);
    await expect(
      service.update("Quotes", record.id, {
        Quoted_Items: [{ ...rows[0], Line_Tax: [vat, sales] }] as never,
      }),
    ).rejects.toThrow();
  });

  it("clones and converts stored lines with the same numbers", async () => {
    const service = await makeTaxed();
    const { record, rows } = await stored(service);
    const { id: _id, ...copy } = rows[0] as Line;
    const clone = await service.create(
      "Quotes",
      { Subject: "Copy", Account_Name: account, Quoted_Items: [copy] as never },
      { cloneFrom: record.id },
    );
    expect(clone.fields.Grand_Total).toBe(120);
    await expect(quote(service, [copy as never])).rejects.toMatchObject(notOfProduct("Vat"));
    const invoice = await service.get("Invoices", await service.convertQuoteToInvoice(record.id));
    expect(invoice.fields.Grand_Total).toBe(120);
  });
});

describe("product checkboxes on create", () => {
  it("keeps Taxable and Product Active as sent", async () => {
    const service = await makeTaxed();
    const sent = await service.create("Products", {
      Product_Name: "P",
      Taxable: true,
      Product_Active: false,
    });
    expect(sent.fields).toMatchObject({ Taxable: true, Product_Active: false });
    const bare = await service.create("Products", { Product_Name: "Q" });
    expect(bare.fields).toMatchObject({ Taxable: false, Product_Active: true });
  });
});

it("the label of a tax reads as the reference writes it", () => {
  expect(organisationTaxes.map(taxLabel)).toEqual(["Sales Tax - 0.0 %", "Vat - 0.0 %"]);
  expect(taxLabel({ name: "Vat", percentage: 7.5 })).toBe("Vat - 7.5 %");
});
