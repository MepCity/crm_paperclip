import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createFixtureRecordService } from "../fixture";
import { CpqService } from "./service";

it("prices a document among 5,000 products and 200 rules of each kind without delay", {
  timeout: 120_000,
}, async () => {
  const context = {
    orgId: randomUUID(),
    orgSlug: "speed",
    orgName: "Synthetic organization",
    userId: "test-user",
    role: "admin" as const,
  };
  const records = createFixtureRecordService(context);
  const ids: string[] = [];
  await records.atomically(async () => {
    for (let index = 0; index < 5000; index++)
      ids.push(
        (await records.create("Products", { Product_Name: `P ${index}`, Unit_Price: 100 })).id,
      );
  });
  const rules = new CpqService(context, "price");
  for (let index = 0; index < 200; index++)
    await rules.save({
      name: `Rule ${index}`,
      description: "",
      active: true,
      module: "Quotes",
      layoutId: "Quotes:layout:default",
      type: "direct",
      field: "List_Price",
      criteria: { rows: [{ field: "Subject", comparator: "contains", value: "Q" }], pattern: "1" },
      products: [
        {
          productId: ids[index * 10] ?? null,
          criteria: {
            rows: [{ field: "Product:Unit_Price", comparator: "greater_than", value: 1 }],
            pattern: "1",
          },
          price: { kind: "direct", base: "rate", value: 50 },
        },
      ],
    });
  const configurator = new CpqService(context, "product");
  for (let index = 0; index < 200; index++)
    await configurator.save({
      name: `Set ${index}`,
      description: "",
      active: true,
      module: "Quotes",
      layoutId: "Quotes:layout:default",
      on: "both",
      criteria: null,
      products: [{ productId: ids[index * 10], criteria: null }],
      required: [
        {
          productId: ids[index * 10 + 1],
          quantity: { kind: "absolute", value: 1 },
          description: null,
          free: false,
          duplicates: "skip",
        },
      ],
      suggested: [],
      excluded: [ids[index * 10 + 4000 - index * 9]],
      update: null,
      limits: { min: null, max: 100 },
    });
  const { rule: flow } = await new CpqService(context, "guided").save({
    name: "Find",
    description: "",
    active: true,
    module: "Quotes",
    layoutId: "Quotes:layout:default",
    questions: [
      { title: "Name", text: "Which?", inputs: [{ module: "Products", field: "Product_Name" }] },
    ],
  });
  const input = {
    Subject: "Q",
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Quoted_Items: ids.slice(0, 200).map((id) => ({
      Product_Name: { module: "Products", id },
      Quantity: 2,
      List_Price: 1,
    })) as never,
  };
  await records.create("Quotes", input);
  const started = performance.now();
  for (let run = 0; run < 5; run++) await records.previewLines?.("Quotes", { input });
  const preview = (performance.now() - started) / 5;
  const again = performance.now();
  const quote = await records.create("Quotes", input);
  const write = performance.now() - again;
  expect((quote.fields.Quoted_Items as unknown as { List_Price: number }[])[190]?.List_Price).toBe(
    50,
  );
  const asked = performance.now();
  const found = await records.guidedProducts?.("Quotes", flow.id, [
    { question: 0, input: 0, text: "P 4" },
  ]);
  const search = performance.now() - asked;
  expect(found?.total).toBe(1111);
  // Far above what it takes, so that a slow machine does not fail it.
  expect(preview).toBeLessThan(1000);
  expect(write).toBeLessThan(2000);
  expect(search).toBeLessThan(1000);
});
