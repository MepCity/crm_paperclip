import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFixtureRecordService } from "../fixture";
import type { ProductRuleInput, RequiredProduct } from "./model";
import { companionQuantity, requirementCircle } from "./products";
import { CpqService } from "./service";

const setup = () => {
  const context = {
    orgId: randomUUID(),
    orgSlug: "product-rules",
    orgName: "Synthetic organization",
    userId: "test-user",
    role: "admin" as const,
  };
  const records = createFixtureRecordService(context);
  const rules = new CpqService(context, "product");
  const product = async (Product_Name: string, Unit_Price = 100, more = {}) => {
    const { id } = await records.create("Products", { Product_Name, Unit_Price, ...more });
    return { module: "Products", id, name: Product_Name };
  };
  const document = (rows: object[], more = {}) => ({
    Subject: "Q",
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Quoted_Items: rows as never,
    ...more,
  });
  const quote = (rows: object[], more = {}) => records.create("Quotes", document(rows, more));
  const update = (id: string, rows: object[], more = {}) =>
    records.update("Quotes", id, { Quoted_Items: rows as never, ...more });
  return { context, records, rules, product, document, quote, update };
};
type Line = Record<string, unknown> & { id: string };
const rowsOf = (record: { fields: Record<string, unknown> }, field = "Quoted_Items") =>
  record.fields[field] as Line[];
/** Name, quantity and price of each line. */
const shown = (record: { fields: Record<string, unknown> }, field?: string) =>
  rowsOf(record, field).map((row) => [
    (row.Product_Name as { name: string }).name,
    row.Quantity,
    row.List_Price,
  ]);
const line = (Product_Name: unknown, Quantity = 1, List_Price = 100) => ({
  Product_Name,
  Quantity,
  List_Price,
});
const needs = (productId: string, more: Partial<RequiredProduct> = {}): RequiredProduct => ({
  productId,
  quantity: { kind: "absolute", value: 1 },
  description: null,
  free: false,
  duplicates: "skip",
  ...more,
});
const rule = (
  products: readonly (string | null)[],
  more: Partial<ProductRuleInput> = {},
): ProductRuleInput => ({
  name: `Rule ${randomUUID()}`,
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  on: "both",
  criteria: null,
  products: products.map((productId) => ({ productId, criteria: null })),
  required: [],
  suggested: [],
  excluded: [],
  update: null,
  limits: null,
  ...more,
});
const times = (multiplier: number, rounding: "exact" | "ceil" | "floor" = "exact") =>
  ({ kind: "formula", rounding, multiplier }) as const;
/** The fields a write was refused for; null when it was not refused. */
const fieldsOf = (work: Promise<unknown>): Promise<Record<string, string[]> | null> =>
  work.then(
    () => null,
    (error) => error.fieldErrors ?? { other: [String(error)] },
  );

describe("quantities of companions", () => {
  it("multiplies exactly and rounds only where the rule says so", () => {
    expect(companionQuantity(times(0.1), 3)).toBe(0.3);
    expect(companionQuantity(times(0.1, "ceil"), 30)).toBe(3);
    expect(companionQuantity(times(0.1, "ceil"), 31)).toBe(4);
    expect(companionQuantity(times(0.1, "floor"), 39)).toBe(3);
    expect(companionQuantity(times(1.1, "floor"), 10)).toBe(11);
    expect(companionQuantity(times(0.1, "floor"), 9)).toBe(0);
    expect(companionQuantity({ kind: "absolute", value: 2 }, 50)).toBe(2);
  });
});

describe("required products", () => {
  it("adds them once, and moves their quantity with that of the product", async () => {
    const { rules, product, quote, update } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal", 5)];
    await rules.save(rule([pipe.id], { required: [needs(seal.id, { quantity: times(2) })] }));
    const made = await quote([line(pipe, 3)]);
    expect(shown(made)).toEqual([
      ["Pipe", 3, 100],
      ["Seal", 6, 5],
    ]);
    expect(rowsOf(made)[1]?.Product_Rule).toMatchObject({ kind: "required", for: pipe.id });
    expect(made.fields.Grand_Total).toBe(330);
    expect(shown(await update(made.id, rowsOf(made), { Subject: "Again" }))).toHaveLength(2);
    const [first, second] = rowsOf(made);
    const more = await update(made.id, [{ ...first, Quantity: 4 }, second as Line]);
    expect(shown(more)).toEqual([
      ["Pipe", 4, 100],
      ["Seal", 8, 5],
    ]);
    expect(rowsOf(more)[1]?.id).toBe(second?.id);
  });

  it("takes them away with the last line of their product, and brings them back when removed", async () => {
    const { rules, product, quote, update } = setup();
    const [pipe, seal, other] = [await product("Pipe"), await product("Seal"), await product("O")];
    const { rule: saved } = await rules.save(rule([pipe.id], { required: [needs(seal.id)] }));
    const made = await quote([line(pipe), line(other)]);
    const [first, second] = rowsOf(made) as [Line, Line];
    const again = await update(made.id, [first, second]);
    expect(shown(again)).toHaveLength(3);
    const third = rowsOf(again)[2] as Line;
    expect(shown(await update(made.id, [second, third])).map(([name]) => name)).toEqual(["O"]);

    // Only on creation: what somebody takes out afterwards stays out.
    const { id, revision, position: _p, kind: _k, ...input } = saved;
    const { createdAt: _a, createdBy: _b, updatedAt: _c, updatedBy: _d, ...own } = input;
    await rules.save({ ...own, on: "create" }, { id, revision });
    const next = await quote([line(pipe)]);
    expect(shown(next)).toHaveLength(2);
    expect(shown(await update(next.id, [rowsOf(next)[0] as Line]))).toHaveLength(1);
  });

  it("keeps what another product of the rule needs too, in its quantity", async () => {
    const { rules, product, quote, update } = setup();
    const [pipe, hose, seal] = [
      await product("Pipe"),
      await product("Hose"),
      await product("Seal"),
    ];
    await rules.save(
      rule([pipe.id, hose.id], { required: [needs(seal.id, { quantity: times(2) })] }),
    );
    const made = await quote([line(pipe, 1), line(hose, 5)]);
    expect(shown(made).map(([name, count]) => [name, count])).toEqual([
      ["Pipe", 1],
      ["Hose", 5],
      ["Seal", 2],
    ]);
    const [, second, third] = rowsOf(made) as [Line, Line, Line];
    const left = await update(made.id, [second, third]);
    expect(shown(left).map(([name, count]) => [name, count])).toEqual([
      ["Hose", 5],
      ["Seal", 10],
    ]);
    expect(rowsOf(left)[1]?.id).toBe(third.id);
  });

  it("follows requirements of requirements, and refuses a circle", async () => {
    const { rules, product, quote } = setup();
    const [a, b, c] = [await product("A"), await product("B"), await product("C")];
    await rules.save(rule([a.id], { required: [needs(b.id, { quantity: times(2) })] }));
    await rules.save(rule([b.id], { required: [needs(c.id, { quantity: times(3) })] }));
    expect(shown(await quote([line(a, 2)])).map(([name, count]) => [name, count])).toEqual([
      ["A", 2],
      ["B", 4],
      ["C", 12],
    ]);
    const back = rule([c.id], { required: [needs(a.id)] });
    const refused = await fieldsOf(rules.save(back));
    expect(refused?.required?.[0]).toMatch(/[ABC] → [ABC] → [ABC] → [ABC]/);
    expect(await fieldsOf(rules.save(rule([a.id], { required: [needs(a.id)] })))).toHaveProperty(
      "required",
    );
    // Switched off it may be stored, but not switched on.
    const { rule: off } = await rules.save({ ...back, active: false });
    expect(await fieldsOf(rules.setActive(off.id, true))).toHaveProperty("required");
    expect(requirementCircle([])).toBeNull();
  });

  it("overwrites, skips or repeats what the user added already", async () => {
    const { rules, product, quote } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal", 5)];
    const save = async (duplicates: RequiredProduct["duplicates"]) => {
      for (const { id } of await rules.list()) await rules.remove(id);
      const wanted = needs(seal.id, { duplicates, quantity: times(2), free: true });
      await rules.save(rule([pipe.id], { required: [wanted] }));
      return shown(await quote([line(pipe, 3), line(seal, 1, 4)]));
    };
    expect(await save("skip")).toEqual([
      ["Pipe", 3, 100],
      ["Seal", 1, 4],
    ]);
    expect(await save("overwrite")).toEqual([
      ["Pipe", 3, 100],
      ["Seal", 6, 0],
    ]);
    expect(await save(null)).toEqual([
      ["Pipe", 3, 100],
      ["Seal", 1, 4],
      ["Seal", 6, 0],
    ]);
  });

  it("gives them for free unless a price rule says otherwise", async () => {
    const { context, rules, product, quote, update } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal", 50)];
    const required = [needs(seal.id, { free: true, quantity: times(1) })];
    await rules.save(rule([pipe.id], { required }));
    const free = await quote([line(pipe)]);
    expect(shown(free)[1]).toEqual(["Seal", 1, 0]);
    const [first, second] = rowsOf(free) as [Line, Line];
    expect(shown(await update(free.id, [{ ...first, Quantity: 2 }, second]))[1]).toEqual([
      "Seal",
      2,
      0,
    ]);
    const prices = new CpqService(context, "price");
    const { rule: price } = await prices.save({
      name: "Half",
      description: "",
      active: true,
      module: "Quotes",
      layoutId: "Quotes:layout:default",
      type: "direct",
      field: "List_Price",
      criteria: null,
      products: [
        {
          productId: seal.id,
          criteria: null,
          price: { kind: "direct", base: "rate", value: 50 },
        },
      ],
    });
    const priced = await quote([line(pipe)]);
    expect(shown(priced)[1]).toEqual(["Seal", 1, 25]);
    await prices.remove(price.id);
    const [base, companion] = rowsOf(priced) as [Line, Line];
    expect(shown(await update(priced.id, [{ ...base, Quantity: 3 }, companion]))[1]).toEqual([
      "Seal",
      3,
      0,
    ]);
  });

  it("does not touch saved documents when a rule comes, changes or goes", async () => {
    const { rules, product, quote, update } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal")];
    const old = await quote([line(pipe)]);
    const { rule: saved } = await rules.save(rule([pipe.id], { required: [needs(seal.id)] }));
    expect(shown(await update(old.id, rowsOf(old), { Subject: "New" }))).toHaveLength(1);
    const made = await quote([line(pipe)]);
    await rules.remove(saved.id);
    expect(shown(await update(made.id, rowsOf(made), { Subject: "New" }))).toHaveLength(2);
  });

  it("hands the lines over to an order, an invoice and a copy without adding any", async () => {
    const { records, rules, product, quote } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal", 50)];
    const free = [needs(seal.id, { free: true })];
    for (const module of ["Quotes", "Sales_Orders", "Invoices"] as const)
      await rules.save(
        rule([pipe.id], { module, layoutId: `${module}:layout:default`, required: free }),
      );
    const made = await quote([line(pipe, 2)]);
    const orderId = await records.convertDocument("Quotes", made.id, "Sales_Orders");
    const stored = await records.get("Sales_Orders", orderId);
    expect(shown(stored, "Ordered_Items")).toEqual(shown(made));
    expect(rowsOf(stored, "Ordered_Items")[1]?.Product_Rule).toMatchObject({ free: true });
    const { Quoted_Items, ...rest } = made.fields;
    const copy = await records.create(
      "Quotes",
      {
        Subject: "Copy",
        Account_Name: rest.Account_Name as never,
        Quoted_Items: (Quoted_Items as unknown as Line[]).map(
          ({ id: _id, ...row }) => row,
        ) as never,
      },
      { cloneFrom: made.id },
    );
    expect(shown(copy)).toEqual(shown(made));
  });
});

describe("the other actions of a product rule", () => {
  it("refuses products that exclude each other and quantities outside the limits", async () => {
    const { rules, product, quote, update } = setup();
    const [pipe, hose] = [await product("Pipe"), await product("Hose")];
    const old = await quote([line(pipe), line(hose)]);
    await rules.save(
      rule([pipe.id], { name: "Kit", excluded: [hose.id], limits: { min: 2, max: 10 } }),
    );
    const refused = await fieldsOf(quote([line(pipe, 5), line(hose)]));
    expect(refused?.["Quoted_Items[1].Product_Name"]?.[0]).toBe(
      "Pipe and Hose cannot be in one document (Kit).",
    );
    expect(await fieldsOf(quote([line(pipe, 1)]))).toHaveProperty(["Quoted_Items[0].Quantity"]);
    // The units of all its lines count together, and 0.1 + 0.2 is 0.3.
    expect(await fieldsOf(quote([line(pipe, 9.9), line(pipe, 0.2)]))).toHaveProperty([
      "Quoted_Items[0].Quantity",
    ]);
    expect(await fieldsOf(quote([line(pipe, 9.8), line(pipe, 0.2)]))).toBeNull();
    // Beside a line that stays as it is, a new one counts all the same.
    const kit = await quote([line(pipe, 9)]);
    expect(await fieldsOf(update(kit.id, [...rowsOf(kit), line(hose)]))).toHaveProperty([
      "Quoted_Items[1].Product_Name",
    ]);
    expect(await fieldsOf(update(kit.id, [...rowsOf(kit), line(pipe, 2)]))).toHaveProperty([
      "Quoted_Items[0].Quantity",
    ]);
    expect(await fieldsOf(update(kit.id, [...rowsOf(kit), line(pipe, 1)]))).toBeNull();
    // What was agreed before the rule can still be saved, also when another quantity changes.
    expect(shown(await update(old.id, rowsOf(old), { Subject: "New" }))).toHaveLength(2);
    const [one, two] = rowsOf(old) as [Line, Line];
    expect(shown(await update(old.id, [{ ...one, Quantity: 2 }, two]))).toHaveLength(2);
  });

  it("writes quantity and description of its own product, under its conditions", async () => {
    const { rules, product, quote } = setup();
    const pipe = await product("Pipe");
    await rules.save(
      rule([pipe.id], {
        criteria: { rows: [{ field: "Subject", comparator: "equal", value: "Big" }], pattern: "1" },
        update: { Quantity: 12, Description: "By the dozen" },
      }),
    );
    expect(shown(await quote([line(pipe)]))[0]?.[1]).toBe(1);
    const [row] = rowsOf(await quote([line(pipe)], { Subject: "Big" }));
    expect(row).toMatchObject({ Quantity: 12, Description: "By the dozen" });
  });

  it("tells before saving what will change and what goes with it, and stores nothing", async () => {
    const { records, rules, product, document, quote } = setup();
    const [pipe, seal, tape] = [
      await product("Pipe"),
      await product("Seal", 5),
      await product("Tape", 7, { Description: "Grey" }),
    ];
    const gone = await product("Gone", 1, { Product_Active: false });
    const { rule: saved } = await rules.save(
      rule([pipe.id], {
        name: "Kit",
        required: [needs(seal.id, { quantity: times(2) })],
        suggested: [
          { productId: tape.id, quantity: times(1), description: null, free: true },
          { productId: gone.id, quantity: times(1), description: null, free: false },
        ],
      }),
    );
    const input = document([line(pipe, 3)]);
    const answer = await records.previewLines("Quotes", { input });
    expect(answer?.from).toEqual([0, null]);
    expect(answer?.changes).toEqual([{ kind: "added", rule: "Kit", product: "Seal", quantity: 6 }]);
    expect(answer?.suggestions).toEqual([
      {
        rule: { id: saved.id, name: "Kit" },
        base: "Pipe",
        product: { id: tape.id, name: "Tape" },
        quantity: 3,
        description: "Grey",
        unitPrice: 0,
        taxes: [],
        free: true,
      },
    ]);
    const taken = { ...line(tape, 3, 0), Product_Rule: { id: saved.id } };
    const made = await quote([line(pipe, 3), taken]);
    expect(shown(made)[1]).toEqual(["Tape", 3, 0]);
    expect(rowsOf(made)[1]?.Product_Rule).toMatchObject({ kind: "suggested", free: true });
    // Naming a rule that does not suggest the product gives nothing away.
    const claimed = { ...line(seal, 1, 5), Product_Rule: { id: saved.id, free: true } };
    expect(rowsOf(await quote([claimed]))[0]).not.toHaveProperty("Product_Rule");
  });

  it("works for any product somebody chose, but not for its own additions", async () => {
    const { rules, product, quote } = setup();
    const [pipe, hose, service] = [
      await product("Pipe"),
      await product("Hose"),
      await product("S"),
    ];
    await rules.save(rule([null], { required: [needs(service.id)] }));
    expect(shown(await quote([line(pipe), line(hose)])).map(([name]) => name)).toEqual([
      "Pipe",
      "Hose",
      "S",
    ]);
  });

  it("refuses rules that do nothing or contradict themselves", async () => {
    const { rules, product } = setup();
    const [pipe, seal] = [await product("Pipe"), await product("Seal")];
    expect(await fieldsOf(rules.save(rule([pipe.id])))).toHaveProperty("actions");
    expect(
      await fieldsOf(
        rules.save(
          rule([null], {
            required: [needs(seal.id, { quantity: times(1) })],
            excluded: [seal.id],
            limits: { min: 5, max: 2 },
            update: { Quantity: 0, Description: null },
          }),
        ),
      ),
    ).toEqual({
      "required.0.quantity": [expect.any(String)],
      "excluded.0.productId": [expect.any(String)],
      "limits.max": [expect.any(String)],
      "update.Quantity": [expect.any(String)],
    });
  });
});
