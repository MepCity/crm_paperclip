import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ProfilePermissions } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { OrgContext } from "../tenancy/types";
import type { RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";
import { fixtureModules } from "./fixture/registry";
import { headerTaxRates } from "./tax";

const context = (over: Partial<OrgContext> = {}): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "inventory",
  orgName: "Inventory",
  userId: "test-user",
  role: "admin",
  ...over,
});
const make = (ctx = context()) => createFixtureRecordService(ctx);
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
type Row = Record<string, unknown> & { id: string };

const account = { module: "Accounts", id: "500000000000000000" };
const rowsOf = (record: { fields: Record<string, unknown> }, field: string) =>
  record.fields[field] as Row[];

async function product(service: Service, fields: RecordInput = {}) {
  const input = { Product_Name: "Part", Unit_Price: 100, Taxable: true, Tax: ["Vat"], ...fields };
  return { module: "Products", id: (await service.create("Products", input)).id };
}
async function quote(service: Service, more: RecordInput = {}, line: RecordInput = {}) {
  const Product_Name = await product(service);
  const record = await service.create("Quotes", {
    Subject: "Agreed",
    Account_Name: account,
    Quoted_Items: [
      { Product_Name, Quantity: 2, List_Price: 50, Line_Tax: [{ name: "Vat" }], ...line },
    ],
    ...more,
  } as RecordInput);
  return { id: record.id, Product_Name, record };
}
/** A member of the organisation with the standard profile and what the test changes in it. */
function asMember(
  ctx: OrgContext,
  options: {
    change?: (permissions: ProfilePermissions) => void;
    readable?: readonly string[];
    hidden?: readonly (readonly [module: string, field: string])[];
  } = {},
): Service {
  const permissions = structuredClone(standardPermissions()) as ProfilePermissions;
  options.change?.(permissions);
  const userId = "restricted";
  const snapshot = buildAccessSnapshot({
    orgId: ctx.orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions },
    fieldRows: (options.hidden ?? []).map(([module, field]) => ({
      module,
      field,
      access: "hidden" as const,
    })),
    roles: [{ id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: [
      { userId, roleId: "ceo", profileId: "p" },
      { userId: ctx.userId, roleId: "ceo", profileId: "p" },
    ],
    groupMembers: [],
    defaults: (options.readable ?? []).map((module) => ({ module, level: "public_read" as const })),
    rules: [],
  });
  return createFixtureRecordService(
    { ...ctx, userId, role: "member" },
    { access: async () => snapshot },
  );
}
const demand = async (service: Service, id: string) =>
  (await service.get("Products", id)).fields.Qty_in_Demand ?? 0;

describe("conversion of documents", () => {
  it("carries a quote to an order and on to an invoice, with links back", async () => {
    const service = make();
    const { id, record, Product_Name } = await quote(service, {
      Discount_Percentage: 10,
      Header_Tax: ["Vat"],
      Adjustment: 1,
    });
    expect(await service.conversionTargets("Quotes", id)).toEqual(["Sales_Orders", "Invoices"]);
    const orderId = await service.convertDocument("Quotes", id, "Sales_Orders");
    const order = await service.get("Sales_Orders", orderId);
    expect(order.fields).toMatchObject({
      Subject: "Agreed",
      Status: "Created",
      Quote_Name: { module: "Quotes", id },
      Grand_Total: record.fields.Grand_Total,
    });
    expect(await demand(service, Product_Name.id)).toBe(2);
    expect(await service.conversionTargets("Quotes", id)).toEqual([]);

    const invoiceId = await service.convertDocument("Sales_Orders", orderId, "Invoices");
    const invoice = await service.get("Invoices", invoiceId);
    expect(invoice.fields).toMatchObject({
      Sales_Order: { module: "Sales_Orders", id: orderId },
      Grand_Total: record.fields.Grand_Total,
    });
    expect(await service.conversionTargets("Sales_Orders", orderId)).toEqual([]);
    expect(await demand(service, Product_Name.id)).toBe(2);
  });

  it("happens once, also when asked for several times at the same moment", async () => {
    const service = make();
    const { id, Product_Name } = await quote(service);
    const all = await Promise.allSettled(
      [1, 2, 3, 4].map(() => service.convertDocument("Quotes", id, "Sales_Orders")),
    );
    const done = all.flatMap((item) => (item.status === "fulfilled" ? [item.value] : []));
    expect(done).toHaveLength(1);
    expect(await demand(service, Product_Name.id)).toBe(2);
    await expect(service.convertDocument("Quotes", id, "Invoices")).rejects.toMatchObject({
      code: "conflict",
    });
    const orderId = String(done[0]);
    const invoices = await Promise.allSettled(
      [1, 2, 3].map(() => service.convertDocument("Sales_Orders", orderId, "Invoices")),
    );
    expect(invoices.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    // Without its order the quote can be converted again.
    await service.delete("Sales_Orders", [orderId]);
    expect(await service.conversionTargets("Quotes", id)).toEqual(["Sales_Orders", "Invoices"]);
  });

  it("refuses a target the document does not have and a document of another organisation", async () => {
    const service = make();
    const { id } = await quote(service);
    await expect(
      service.convertDocument("Sales_Orders", id, "Sales_Orders" as never),
    ).rejects.toMatchObject({ code: "validation" });
    const other = make();
    await expect(other.convertDocument("Quotes", id, "Sales_Orders")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(other.conversionTargets("Quotes", id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("needs the right to create the target", async () => {
    const ctx = context();
    const { id } = await quote(make(ctx));
    const restricted = asMember(ctx, {
      change: (permissions) => {
        const own = permissions.modules.Sales_Orders;
        if (!own) throw new Error("Sales orders are missing from the standard profile.");
        own.create = false;
      },
      readable: ["Quotes"],
    });
    expect(await restricted.conversionTargets("Quotes", id)).toEqual(["Invoices"]);
    await expect(restricted.convertDocument("Quotes", id, "Sales_Orders")).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(restricted.saveTaxes([{ name: "Vat", percentage: 1 }])).rejects.toMatchObject({
      code: "permission_denied",
    });
  });
});

describe("demand of products", () => {
  it("rises with a created order only, and not again when it is edited", async () => {
    const service = make();
    const Product_Name = await product(service);
    const order = (Status: string) =>
      service.create("Sales_Orders", {
        Subject: "S",
        Account_Name: account,
        Status,
        Ordered_Items: [
          { Product_Name, Quantity: 2, List_Price: 1 },
          { Product_Name, Quantity: 3, List_Price: 1 },
        ],
      });
    const created = await order("Created");
    expect(await demand(service, Product_Name.id)).toBe(5);
    await order("Approved");
    await service.update("Sales_Orders", created.id, { Subject: "S2" });
    expect(await demand(service, Product_Name.id)).toBe(5);
  });
});

describe("taxes of an organisation", () => {
  it("apply to new documents and leave stored ones as they are", async () => {
    const service = await makeTaxed();
    const { id, Product_Name, record } = await quote(service, { Header_Tax: ["Vat"] });
    expect(record.fields.Grand_Total).toBe(144);
    await service.saveTaxes([
      { name: "Sales Tax", percentage: 0 },
      { name: "Vat", percentage: 10 },
    ]);
    const edited = await service.update("Quotes", id, { Subject: "Later" });
    expect(edited.fields.Grand_Total).toBe(144);
    const order = await service.get(
      "Sales_Orders",
      await service.convertDocument("Quotes", id, "Sales_Orders"),
    );
    expect(order.fields.Grand_Total).toBe(144);
    const fresh = await service.create("Purchase_Orders", {
      Subject: "New",
      Vendor_Name: {
        module: "Vendors",
        id: (await service.create("Vendors", { Vendor_Name: "V" })).id,
      },
      Purchase_Items: [
        { Product_Name, Quantity: 1, List_Price: 100, Line_Tax: [{ name: "Vat", percentage: 99 }] },
      ],
    } as RecordInput);
    expect(fresh.fields.Grand_Total).toBe(110);
  });

  it("keep a stored document editable after its tax was removed", async () => {
    const service = make();
    const before = await service.listTaxes();
    await service.saveTaxes([...before, { name: "Extra", percentage: 25 }]);
    // Forms read the projection, the record rules the full definition: both offer the new tax.
    for (const metadata of [
      await service.getModuleProjection("Products"),
      await service.getModule("Products"),
    ])
      expect(metadata.fields.find((field) => field.apiName === "Tax")?.picklist?.at(-1)).toEqual({
        displayValue: "Extra - 25.0 %",
        storedValue: "Extra",
      });
    const { id, Product_Name } = await quote(service);
    await service.update("Products", Product_Name.id, { Tax: ["Extra"] });
    const taxed = await service.update("Quotes", id, {
      Header_Tax: ["Extra"],
      Quoted_Items: [
        { Product_Name, Quantity: 1, List_Price: 100, Line_Tax: [{ name: "Extra" }] },
      ] as never,
    });
    expect(taxed.fields.Grand_Total).toBe(156.25);
    // Refused while a product still uses the tax.
    await expect(service.saveTaxes(before)).rejects.toMatchObject({
      fieldErrors: { taxes: ["Extra is used by products. Remove it there first."] },
    });
    await service.update("Products", Product_Name.id, { Tax: [] });
    await service.saveTaxes(before);
    const edited = await service.update("Quotes", id, {
      Header_Tax: ["Extra"],
      Quoted_Items: rowsOf(taxed, "Quoted_Items") as never,
      Adjustment: 1,
    });
    expect(edited.fields.Grand_Total).toBe(157.25);
    await expect(
      service.update("Products", Product_Name.id, { Tax: ["Extra"] }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it.each([
    [[{ name: " ", percentage: 1 }], "taxes[0].name"],
    [
      [
        { name: "A", percentage: 1 },
        { name: "a", percentage: 1 },
      ],
      "taxes[1].name",
    ],
    [[{ name: "A", percentage: 101 }], "taxes[0].percentage"],
    [[{ name: "A", percentage: null }], "taxes[0].percentage"],
  ])("refuses %j", async (taxes, key) => {
    await expect(make().saveTaxes(taxes as never)).rejects.toMatchObject({
      fieldErrors: { [key]: [expect.any(String)] },
    });
  });

  it("are separate for every organisation", async () => {
    const first = make();
    const second = make();
    const taxes = (await first.listTaxes()).map((tax) => ({ ...tax, percentage: 7 }));
    await first.saveTaxes(taxes);
    expect((await second.listTaxes()).map((tax) => tax.percentage)).toEqual([0, 0]);
  });

  it("are 0 % until edited, while documents from before keep their amounts", async () => {
    const service = make();
    // The demo documents carry Vat at 20 %, like those saved while that was the default.
    const { records } = await service.list("Quotes", {
      viewId: "all-quotes",
      page: 1,
      perPage: 100,
    });
    const old = records.find(({ fields }) =>
      (fields.Quoted_Items as Row[] | null)?.some((row) =>
        (row.Line_Tax as { percentage: number }[]).some((tax) => tax.percentage === 20),
      ),
    );
    if (!old) throw new Error("Expected a quote with Vat.");
    const edited = await service.update("Quotes", old.id, { Subject: "Renamed" });
    expect(edited.fields.Grand_Total).toBe(old.fields.Grand_Total);
    expect(rowsOf(edited, "Quoted_Items").map((row) => row.Line_Tax)).toEqual(
      rowsOf(old, "Quoted_Items").map((row) => row.Line_Tax),
    );
    // Documents from before rates were stored name their tax only.
    expect(headerTaxRates({ Header_Tax: ["Vat"] })).toEqual([{ name: "Vat", percentage: 20 }]);
    const { record } = await quote(service, { Header_Tax: ["Vat"] });
    expect(record.fields.Grand_Total).toBe(100);
    const metadata = await service.getModule("Quotes");
    expect(
      metadata.fields.find((field) => field.apiName === "Header_Tax")?.picklist,
    ).toContainEqual({ displayValue: "Vat - 0.0 %", storedValue: "Vat" });
  });
});

describe("price books", () => {
  const ranges = [
    { From_Range: 1, To_Range: 10, Discount: 0 },
    { From_Range: 11, To_Range: 20, Discount: 50 },
  ];
  const book = (service: Service, more: RecordInput = {}) =>
    service.create("Price_Books", {
      Price_Book_Name: "Bulk",
      Active: true,
      Pricing_Model: "Flat",
      Pricing_Details: ranges,
      ...more,
    } as RecordInput);
  const DOCUMENTS = [
    ["Quotes", "Quoted_Items"],
    ["Invoices", "Invoiced_Items"],
    ["Sales_Orders", "Ordered_Items"],
    ["Purchase_Orders", "Purchase_Items"],
  ] as const;

  it.each(DOCUMENTS)("set the unit price of a line of %s", async (module, items) => {
    const service = make();
    const Product_Name = await product(service);
    const { id } = await book(service);
    const vendor = await service.create("Vendors", { Vendor_Name: "V" });
    const order = (Quantity: number) =>
      service.create(module, {
        Subject: "D",
        ...(module === "Purchase_Orders"
          ? { Vendor_Name: { module: "Vendors", id: vendor.id } }
          : { Account_Name: account }),
        // The price sent by the client does not count.
        [items]: [
          { Product_Name, Quantity, List_Price: 1, Price_Book_Name: { module: "Price_Books", id } },
        ],
      } as RecordInput);
    const price = async (quantity: number) => rowsOf(await order(quantity), items)[0]?.List_Price;
    expect([await price(10), await price(11), await price(21)]).toEqual([100, 50, 100]);
  });

  it("are not offered to a reader who may not see their terms or the list price", async () => {
    const ctx = context();
    const service = make(ctx);
    const Product_Name = await product(service);
    await book(service);
    const offered = async (hidden: readonly (readonly [string, string])[]) =>
      asMember(ctx, { readable: ["Products", "Price_Books"], hidden }).priceBooksOf(
        Product_Name.id,
      );
    expect((await offered([])).books.length).toBeGreaterThan(0);
    expect((await offered([["Price_Books", "Pricing_Details"]])).books).toEqual([]);
    expect(await offered([["Products", "Unit_Price"]])).toEqual({ listPrice: null, books: [] });
  });

  it("average the slices of a differential book", async () => {
    const service = make();
    const Product_Name = await product(service);
    const { id } = await book(service, { Pricing_Model: "Differential" });
    const record = await service.create("Invoices", {
      Subject: "D",
      Account_Name: account,
      Invoiced_Items: [
        {
          Product_Name,
          Quantity: 20,
          List_Price: 1,
          Price_Book_Name: { module: "Price_Books", id },
        },
      ],
    } as RecordInput);
    expect(rowsOf(record, "Invoiced_Items")[0]).toMatchObject({ List_Price: 75, Total: 1500 });
  });

  it("offer only active books that fit the product, and refuse the others", async () => {
    const service = make();
    const Product_Name = await product(service);
    const before = (await service.priceBooksOf(Product_Name.id)).books.length;
    const off = await book(service, { Active: false });
    await book(service, { Price_Book_Name: "On" });
    const offered = await service.priceBooksOf(Product_Name.id);
    expect(offered.listPrice).toBe(100);
    expect(offered.books).toHaveLength(before + 1);
    await expect(
      service.create("Quotes", {
        Subject: "Q",
        Account_Name: account,
        Quoted_Items: [
          {
            Product_Name,
            Quantity: 1,
            List_Price: 1,
            Price_Book_Name: { module: "Price_Books", id: off.id },
          },
        ],
      } as RecordInput),
    ).rejects.toMatchObject({
      fieldErrors: { "Quoted_Items[0].Price_Book_Name": ["This price book is not active."] },
    });
  });

  it.each([
    ["a gap", [ranges[0], { From_Range: 12, To_Range: 20, Discount: 1 }], "[1].From_Range"],
    ["an overlap", [ranges[0], { From_Range: 10, To_Range: 20, Discount: 1 }], "[1].From_Range"],
    ["a reversed range", [{ From_Range: 9, To_Range: 2, Discount: 1 }], "[0].To_Range"],
    ["too much discount", [{ From_Range: 1, To_Range: 2, Discount: 101 }], "[0].Discount"],
    ["no range", [], ""],
  ])("refuse %s", async (_name, Pricing_Details, key) => {
    await expect(book(make(), { Pricing_Details } as RecordInput)).rejects.toMatchObject({
      fieldErrors: { [`Pricing_Details${key}`]: [expect.any(String)] },
    });
  });
});

describe("a sales order that names its quote", () => {
  it("may repeat the quote's taxes after the product lost them, but not others", async () => {
    const service = make();
    const { id, Product_Name } = await quote(service);
    await service.update("Products", Product_Name.id, { Tax: [] });
    const lines = rowsOf(await service.get("Quotes", id), "Quoted_Items");
    const order = (fields: RecordInput) =>
      service.create("Sales_Orders", {
        Subject: "S",
        Account_Name: account,
        Ordered_Items: lines.map(({ id: _, ...line }) => line) as never,
        ...fields,
      });
    const made = await order({ Quote_Name: { module: "Quotes", id } });
    expect(rowsOf(made, "Ordered_Items")[0]?.Line_Tax).toEqual(lines[0]?.Line_Tax);
    await expect(order({})).rejects.toMatchObject({ code: "validation" });
  });
});

describe("orders of a product", () => {
  it.each([
    ["Sales_Orders", "Ordered_Items", "Account_Name"],
    ["Purchase_Orders", "Purchase_Items", "Vendor_Name"],
  ] as const)("are found by a line of %s", async (module, items, party) => {
    const service = make();
    const [wanted, other] = [
      await product(service),
      await product(service, { Product_Name: "Other" }),
    ];
    const vendor = await service.create("Vendors", { Vendor_Name: "V" });
    const order = (Product_Name: typeof wanted) =>
      service.create(module, {
        Subject: "Filtered",
        [party]: party === "Account_Name" ? account : { module: "Vendors", id: vendor.id },
        [items]: [{ Product_Name, Quantity: 1, List_Price: 1 }],
      } as RecordInput);
    const { id } = await order(wanted);
    await order(other);
    const views = await service.listViews(module);
    const found = await service.list(module, {
      viewId: views[0]?.id ?? "",
      page: 1,
      perPage: 10,
      filters: { field: `${items}.Product_Name`, comparator: "equal", value: wanted.id },
    });
    expect(found.records.map((record) => record.id)).toEqual([id]);
  });
});

describe("seeded records", () => {
  it("hold only fields of their module", () => {
    for (const [module, bundle] of Object.entries(fixtureModules)) {
      const known = new Set(bundle.metadata.fields.map((field) => field.apiName));
      for (const { fields } of bundle.generateSeed(new Date("2026-01-01T00:00:00Z")))
        expect(
          Object.keys(fields).filter((name) => name !== "id" && !known.has(name)),
          module,
        ).toEqual([]);
    }
  });
});
