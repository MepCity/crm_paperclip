import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createFixtureRecordService } from "./fixture";
import { fixtureModules } from "./fixture/registry";
import { canMergeRecords } from "./merge-modules";

const refusal = { code: "forbidden", messageKey: "mergeUnsupported" };
const service = () =>
  createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "merging",
    orgName: "Merging",
    userId: "test-user",
    role: "admin",
  });

it("knows the modules whose screens offer it", () => {
  const offered = [...Object.keys(fixtureModules), "CustomModule7"].filter(canMergeRecords);
  expect(offered.sort()).toEqual([
    "Accounts",
    "Contacts",
    "CustomModule7",
    "Deals",
    "Leads",
    "Vendors",
  ]);
});

it("merges nothing in the other modules, one by one or all at once", async () => {
  const records = service();
  const others = Object.entries(fixtureModules).filter(
    ([name, bundle]) => !canMergeRecords(name) && !bundle.readOnly,
  );
  expect(others.length).toBeGreaterThan(10);
  for (const [module] of others) {
    const merge = records.merge(module, { masterId: "1", duplicateIds: ["2"], values: {} });
    await expect(merge, module).rejects.toMatchObject(refusal);
    await expect(records.deduplicate(module, ["id"]), module).rejects.toMatchObject(refusal);
  }
});

it("leaves two orders and the demand for their products as they are", async () => {
  const records = service();
  const order = async (Quantity: number) => {
    const product = await records.create("Products", {
      Product_Name: `Part ${Quantity}`,
      Unit_Price: 10,
    });
    const { id } = await records.create("Sales_Orders", {
      Subject: "Same",
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Status: "Created",
      Ordered_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity, List_Price: 10 },
      ],
    } as never);
    return { id, product: product.id };
  };
  const [a, b] = [await order(2), await order(5)];
  const into = (masterId: string, other: string) => ({
    masterId,
    duplicateIds: [other],
    values: {},
  });
  await expect(records.merge("Sales_Orders", into(a.id, b.id))).rejects.toMatchObject(refusal);
  await expect(records.merge("Products", into(a.product, b.product))).rejects.toMatchObject(
    refusal,
  );
  const demand = async (id: string) => (await records.get("Products", id)).fields.Qty_in_Demand;
  expect([await demand(a.product), await demand(b.product)]).toEqual([2, 5]);
  await expect(records.get("Sales_Orders", b.id)).resolves.toBeDefined();
});
