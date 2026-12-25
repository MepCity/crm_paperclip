import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { administratorPermissions, standardPermissions } from "../../access/catalogue";
import type { AccessLoader } from "../../access-gate";
import { createFixtureRecordService } from "../fixture";
import { readyStore } from "../fixture/open-store";
import type { PriceRuleInput } from "./model";
import { CpqService } from "./service";

const setup = (orgId: string = randomUUID(), zones = {}, now?: () => Date) => {
  const context = {
    orgId,
    orgSlug: "price-rules",
    orgName: "Synthetic organization",
    userId: "test-user",
    role: "admin" as const,
    ...zones,
  };
  const records = createFixtureRecordService(context, now ? { now } : {});
  const rules = new CpqService(context, "price");
  const product = async (Unit_Price: number | null, more = {}) => {
    const { id } = await records.create("Products", {
      Product_Name: `P ${randomUUID()}`,
      Unit_Price,
      ...more,
    });
    return { module: "Products", id };
  };
  const quote = (rows: object[], more = {}) =>
    records.create("Quotes", {
      Subject: "Q",
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Quoted_Items: rows as never,
      ...more,
    });
  return { context, records, rules, product, quote };
};
type Line = Record<string, unknown> & { id: string };
const rowsOf = (record: { fields: Record<string, unknown> }, field = "Quoted_Items") =>
  record.fields[field] as Line[];
const line = (Product_Name: unknown, more = {}) => ({
  Product_Name,
  Quantity: 1,
  List_Price: 1,
  ...more,
});
const when = (field: string, comparator: string, value: unknown) =>
  ({ rows: [{ field, comparator, value }], pattern: "1" }) as PriceRuleInput["criteria"];
const rule = (
  products: PriceRuleInput["products"],
  more: Partial<PriceRuleInput> = {},
): PriceRuleInput => ({
  name: `Rule ${randomUUID()}`,
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  type: "direct",
  field: "List_Price",
  criteria: null,
  products,
  ...more,
});
const direct = (productId: string | null, value: number, base: "rate" | "absolute" = "rate") => ({
  productId,
  criteria: null,
  price: { kind: "direct" as const, base, value },
});

describe("price rules on product lines", () => {
  it("sets the price whatever the caller sends, and names the rule on the line", async () => {
    const { rules, product, quote } = setup();
    const one = await product(100);
    const { rule: saved } = await rules.save(rule([direct(one.id, 90)]));
    const record = await quote([line(one, { List_Price: 5, Quantity: 3 }), line(one)]);
    expect(rowsOf(record)).toMatchObject([
      { List_Price: 90, Total: 270, Price_Rule: { id: saved.id, field: "List_Price" } },
      { List_Price: 90 },
    ]);
    expect(record.fields.Grand_Total).toBe(360);
  });

  it("lets only the first rule that fits set a line, in the order of the list", async () => {
    const { rules, product, quote } = setup();
    const one = await product(100);
    const a = await rules.save(
      rule([direct(one.id, 90)], { criteria: when("Subject", "equal", "A") }),
    );
    const b = await rules.save(rule([direct(null, 10)], { field: "Discount" }));
    const c = await rules.save(rule([direct(one.id, 50)]));
    expect(rowsOf(await quote([line(one, { List_Price: 100 })], { Subject: "A" }))).toMatchObject([
      { List_Price: 90, Discount: 0 },
    ]);
    expect(rowsOf(await quote([line(one, { List_Price: 100 })]))).toMatchObject([
      { List_Price: 100, Discount: 10, Discount_Percentage: 10 },
    ]);
    await rules.reorder([c.rule.id, a.rule.id, b.rule.id]);
    expect(rowsOf(await quote([line(one)]))).toMatchObject([{ List_Price: 50, Discount: 0 }]);
    await rules.setActive(c.rule.id, false);
    await rules.remove(b.rule.id);
    expect(rowsOf(await quote([line(one, { List_Price: 7 })]))).toMatchObject([{ List_Price: 7 }]);
    await expect(rules.reorder([c.rule.id])).rejects.toMatchObject({ name: "ConflictError" });
  });

  it.each([
    // Shortly after midnight in Istanbul, while the day before goes on by UTC.
    ["Europe/Istanbul", "America/Los_Angeles", "2026-10-01T21:30:00Z", "2026-10-02"],
    ["America/Los_Angeles", "Europe/Istanbul", "2026-10-02T06:30:00Z", "2026-10-01"],
    // The night the clocks go forward.
    ["Pacific/Auckland", "Europe/Istanbul", "2026-09-26T12:30:00Z", "2026-09-27"],
  ])(
    "reads the days of a product in %s, whoever saves",
    async (orgTimeZone, timeZone, now, day) => {
      const zones = { orgTimeZone, timeZone };
      const { rules, product, quote } = setup(undefined, zones, () => new Date(now));
      const one = await product(100);
      const made = (value: string) => when("Product:Created_Time", "equal", value);
      const price = async () =>
        rowsOf(await quote([line(one, { List_Price: 100 })]))[0]?.List_Price;
      for (const other of ["2026-09-26", "2026-10-01", "2026-10-02"].filter((item) => item !== day))
        await rules.save(rule([{ ...direct(one.id, 50), criteria: made(other) }]));
      expect(await price()).toBe(100);
      await rules.save(rule([{ ...direct(one.id, 90), criteria: made(day) }]));
      expect(await price()).toBe(90);
    },
  );

  it("asks about the line and its product, and goes on to the next rule out of range", async () => {
    const { rules, product, quote } = setup();
    const one = await product(100, { Product_Code: "ST-1" });
    const other = await product(100, { Product_Code: "XX-1" });
    const steel = when("Product:Product_Code", "starts_with", "ST");
    await rules.save(
      rule([{ ...direct(null, 20), criteria: when("Quantity", "greater_than", 100) }]),
    );
    await rules.save(
      rule(
        [
          {
            productId: one.id,
            criteria: steel,
            price: {
              kind: "volume",
              base: "absolute",
              method: "flat",
              ranges: [{ from: 1, to: 5, value: 80 }],
            },
          },
        ],
        { type: "volume" },
      ),
    );
    await rules.save(rule([{ ...direct(null, 70), criteria: steel }]));
    const record = await quote([
      line(one, { Quantity: 5 }),
      line(one, { Quantity: 6 }),
      line(other, { Quantity: 6 }),
      line(other, { Quantity: 101 }),
    ]);
    expect(rowsOf(record).map((row) => row.List_Price)).toEqual([80, 70, 1, 20]);
  });

  it("keeps saved documents when a rule changes, and what somebody typed afterwards", async () => {
    const { records, rules, product, quote } = setup();
    const one = await product(100);
    const input = rule([direct(one.id, 90)]);
    const { rule: saved } = await rules.save(input);
    const record = await quote([line(one, { Quantity: 2 })]);
    await rules.save({ ...input, products: [direct(one.id, 50)] }, saved);
    const same = await records.update("Quotes", record.id, {
      Subject: "Other",
      Quoted_Items: rowsOf(record) as never,
    });
    expect(rowsOf(same)).toMatchObject([{ List_Price: 90 }]);

    const typed = await records.update("Quotes", record.id, {
      Quoted_Items: [{ ...rowsOf(same)[0], List_Price: 88 }] as never,
    });
    expect(rowsOf(typed)).toMatchObject([{ List_Price: 88, Price_Rule: { typed: true } }]);
    const again = await records.update("Quotes", record.id, { Subject: "Third" });
    expect(rowsOf(again)).toMatchObject([{ List_Price: 88, Price_Rule: { typed: true } }]);

    // Another quantity is another price.
    const more = await records.update("Quotes", record.id, {
      Quoted_Items: [{ ...rowsOf(again)[0], Quantity: 3 }] as never,
    });
    expect(rowsOf(more)).toMatchObject([{ List_Price: 50 }]);
    expect(rowsOf(more)[0]).not.toHaveProperty("Price_Rule.typed");
  });

  it("prices again when something changed that a rule asks about, and takes its price back", async () => {
    const { records, rules, product, quote } = setup();
    const one = await product(100);
    await rules.save(rule([direct(one.id, 90)], { criteria: when("Subject", "equal", "A") }));
    const record = await quote([line(one, { List_Price: 100 })], { Subject: "A" });
    expect(rowsOf(record)).toMatchObject([{ List_Price: 90 }]);
    const without = await records.update("Quotes", record.id, { Subject: "B" });
    expect(rowsOf(without)).toMatchObject([{ List_Price: 100 }]);
    expect(rowsOf(without)[0]).not.toHaveProperty("Price_Rule");
    await records.massUpdate("Quotes", [record.id], { Subject: "A" });
    expect(rowsOf(await records.get("Quotes", record.id))).toMatchObject([{ List_Price: 90 }]);
  });

  it("hands prices over to the order and the invoice, and to a copy", async () => {
    const { records, rules, product, quote } = setup();
    const one = await product(100);
    const input = rule([direct(one.id, 90)]);
    const { rule: saved } = await rules.save(input);
    await rules.save(rule([direct(one.id, 10)], { module: "Sales_Orders", layoutId: "x" }));
    const record = await quote([line(one), line(one, { Quantity: 4 })]);
    await rules.save({ ...input, products: [direct(one.id, 50)] }, saved);
    const orderId = await records.convertDocument("Quotes", record.id, "Sales_Orders");
    const order = await records.get("Sales_Orders", orderId);
    expect(rowsOf(order, "Ordered_Items").map((row) => row.List_Price)).toEqual([90, 90]);
    const { Quote_Number: _number, ...fields } = record.fields;
    const copy = await records.create(
      "Quotes",
      {
        Subject: "Copy",
        Account_Name: fields.Account_Name ?? null,
        Quoted_Items: rowsOf(record).map(({ id: _id, ...row }) => row) as never,
      },
      { cloneFrom: record.id },
    );
    expect(rowsOf(copy).map((row) => row.List_Price)).toEqual([90, 90]);
  });

  it("goes before a price book, and a discount goes on top of one", async () => {
    const { records, rules, product, quote } = setup();
    const one = await product(100);
    const book = await records.create("Price_Books", {
      Price_Book_Name: "Partners",
      Active: true,
      Pricing_Model: "Flat",
      Pricing_Details: [{ From_Range: 1, To_Range: 100, Discount: 20 }] as never,
    });
    const Price_Book_Name = { module: "Price_Books", id: book.id };
    const { rule: off } = await rules.save(
      rule([direct(one.id, 10)], { field: "Discount", type: "direct" }),
    );
    expect(rowsOf(await quote([line(one, { Price_Book_Name })]))).toMatchObject([
      { List_Price: 80, Discount: 8, Price_Book_Name: { id: book.id } },
    ]);
    await rules.setActive(off.id, false);
    await rules.save(rule([direct(one.id, 90)]));
    expect(rowsOf(await quote([line(one, { Price_Book_Name })]))).toMatchObject([
      { List_Price: 90, Price_Book_Name: null },
    ]);
  });

  it("shows the same result before saving and stores nothing", async () => {
    const { context, records, rules, product } = setup();
    const one = await product(100);
    await rules.save(rule([direct(one.id, 90)], { criteria: when("Subject", "equal", "A") }));
    const count = () => readyStore(context, () => new Date())?.modules.get("Quotes")?.records.size;
    const before = count();
    const preview = async (Subject: string, row: object) =>
      (
        await records.previewLines("Quotes", {
          input: { Subject, Quoted_Items: [row] as never },
        })
      ).lines[0];
    const first = await preview("A", line(one, { Quantity: 2 }));
    expect(first).toMatchObject({ List_Price: 90, Total: 180 });
    // The form sends back what it was shown; without the rule the unit price returns.
    const back = await preview("B", first ?? {});
    expect(back).toMatchObject({ List_Price: 100 });
    expect(back).not.toHaveProperty("Price_Rule");
    expect(count()).toBe(before);
  });
});

describe("the list of price rules", () => {
  it("refuses incomplete and contradictory rules", async () => {
    const { rules, product } = setup();
    const { id } = await product(1);
    const problems = async (input: unknown) =>
      rules.save(input).then(
        () => ({}),
        (error) => error.fieldErrors,
      );
    const range = (from: number, to: number, value = 1) => ({ from, to, value });
    const volume = (ranges: object[]) =>
      rule(
        [
          {
            productId: id,
            criteria: null,
            price: { kind: "volume", base: "rate", method: "flat", ranges: ranges as never },
          },
        ],
        { type: "volume" },
      );
    expect(await problems(rule([]))).toHaveProperty("products");
    expect(await problems(rule([direct("1", 5)]))).toHaveProperty(["products.0.productId"]);
    expect(await problems(rule([direct(id, 5), direct(id, 6)]))).toHaveProperty([
      "products.1.productId",
    ]);
    expect(await problems(rule([direct(id, -1)]))).toHaveProperty(["products.0.price.value"]);
    expect(await problems(rule([direct(id, 101)], { field: "Discount" }))).toHaveProperty([
      "products.0.price.value",
    ]);
    expect(await problems(volume([range(1, 5), range(5, 9)]))).toHaveProperty([
      "products.0.price.ranges.1.from",
    ]);
    // A rule that asked for the total would depend on its own result.
    expect(
      await problems(rule([direct(id, 5)], { criteria: when("Grand_Total", "greater_than", 5) })),
    ).toHaveProperty("criteria");
    const saved = await rules.save(rule([direct(id, 5)], { name: "Çelik" }));
    expect(await problems(rule([direct(id, 5)], { name: "ÇELİK" }))).toHaveProperty("name");
    await rules.save({ ...rule([direct(id, 6)]), name: "Çelik" }, saved.rule);
    await expect(
      rules.save({ ...rule([direct(id, 7)]), name: "Çelik" }, saved.rule),
    ).rejects.toMatchObject({ name: "ConflictError" });
    expect(await rules.clone(saved.rule.id)).toMatchObject({ name: "Çelik 2", active: false });
  });

  it("follows the profile and stays inside its organization", async () => {
    const own = setup();
    const { id } = await own.product(100);
    const { rule: saved } = await own.rules.save(rule([direct(id, 90)]));
    const member = { ...own.context, role: "member" as const };
    const access = (features: object): AccessLoader =>
      (async () => ({
        profileKind: "custom",
        permissions: {
          ...standardPermissions(),
          features: { ...standardPermissions().features, ...features },
        },
      })) as unknown as AccessLoader;
    const as = (features: object) => new CpqService(member, "price", { access: access(features) });
    const denied = { code: "permission_denied" };
    await expect(as({}).list()).rejects.toMatchObject(denied);
    await expect(new CpqService(member, "price").list()).rejects.toMatchObject(denied);
    const reader = as({ priceRules: { view: true, create: false, edit: false, delete: false } });
    expect(await reader.list()).toHaveLength(1);
    await expect(reader.save(rule([direct(id, 1)]))).rejects.toMatchObject(denied);
    await expect(reader.save(rule([direct(id, 1)]), saved)).rejects.toMatchObject(denied);
    await expect(reader.setActive(saved.id, false)).rejects.toMatchObject(denied);
    await expect(reader.clone(saved.id)).rejects.toMatchObject(denied);
    await expect(reader.remove(saved.id)).rejects.toMatchObject(denied);
    expect(administratorPermissions().features.priceRules.delete).toBe(true);

    const other = setup();
    expect(await other.rules.list()).toEqual([]);
    await expect(other.rules.get(saved.id)).rejects.toMatchObject({ name: "NotFoundError" });
    const theirs = await other.product(100);
    expect(rowsOf(await other.quote([line(theirs, { List_Price: 7 })]))).toMatchObject([
      { List_Price: 7 },
    ]);
  });
});
