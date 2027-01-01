import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { addTestOptions } from "../customization/test-fields";
import type { OrgContext } from "../tenancy/types";
import type { FieldValue, RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";

type Service = ReturnType<typeof createFixtureRecordService>;
type Line = readonly [product: string, quantity: number];

function setup() {
  const ctx: OrgContext = {
    ...{ orgId: randomUUID(), orgSlug: "demand", orgName: "Demand", userId: "user-1" },
    role: "admin",
  };
  return { ctx, service: createFixtureRecordService(ctx) };
}
const product = async (service: Service, more: RecordInput = {}) =>
  (await service.create("Products", { Product_Name: randomUUID(), Unit_Price: 10, ...more })).id;
const lines = (...rows: Line[]) =>
  rows.map(([id, Quantity]) => ({
    ...{ Product_Name: { module: "Products", id }, Quantity, List_Price: 10 },
  })) as unknown as FieldValue;
const account = { module: "Accounts", id: "500000000000000000" };
const order = async (service: Service, rows: Line[], more: RecordInput = {}) =>
  (
    await service.create("Sales_Orders", {
      ...{
        Subject: "Order",
        Status: "Created",
        Account_Name: account,
        Ordered_Items: lines(...rows),
      },
      ...more,
    })
  ).id;
const demand = async (service: Service, id: string) =>
  (await service.get("Products", id)).fields.Qty_in_Demand;
const restoreAll = async (service: Service, module: string) => {
  const { entries } = await service.recycleBin.list({ module });
  await service.recycleBin.restore(entries.map((entry) => entry.id));
};

it("follows an order through its life", async () => {
  const { service } = setup();
  const part = await product(service);
  const id = await order(service, [[part, 2]]);
  const steps: unknown[] = [await demand(service, part)];
  const after = async (work: Promise<unknown>) => {
    await work;
    steps.push(await demand(service, part));
  };
  await after(service.update("Sales_Orders", id, { Ordered_Items: lines([part, 7]) }));
  for (const Status of ["Cancelled", "Approved", "Delivered", "Created"])
    await after(service.update("Sales_Orders", id, { Status }));
  await after(service.delete("Sales_Orders", [id]));
  await after(restoreAll(service, "Sales_Orders"));
  expect(steps).toEqual([2, 7, 0, 7, 0, 7, 0, 7]);
  expect((await service.get("Products", part)).fields.Qty_in_Stock ?? null).toBeNull();
});

it("follows its lines: several of one product, another product and none", async () => {
  const { service } = setup();
  const [a, b] = [await product(service), await product(service)];
  const both = async () => [await demand(service, a), await demand(service, b)];
  const id = await order(service, [
    [a, 0.1],
    [a, 0.2],
    [b, 5],
  ]);
  expect(await both()).toEqual([0.3, 5]);
  await order(service, [[a, 4]], { Status: "Approved" });
  expect(await both()).toEqual([4.3, 5]);
  await service.update("Sales_Orders", id, { Ordered_Items: lines([a, 1]) });
  expect(await both()).toEqual([5, 0]);
  await service.update("Sales_Orders", id, { Ordered_Items: lines([b, 1]) });
  expect(await both()).toEqual([4, 1]);
});

it("rounds only the sum: a change too small for its own order still counts", async () => {
  const { service } = setup();
  const part = await product(service);
  await order(service, [[part, 1.004]]);
  const id = await order(service, [[part, 1]]);
  expect(await demand(service, part)).toBe(2);
  await service.update("Sales_Orders", id, { Ordered_Items: lines([part, 1.003]) });
  expect(await demand(service, part)).toBe(2.01);
});

it("counts neither closed orders nor statuses that the organization added", async () => {
  const { ctx, service } = setup();
  const part = await product(service);
  await addTestOptions(ctx, "Sales_Orders", "Status", "Waiting");
  for (const Status of ["Delivered", "Cancelled", "Waiting"])
    await order(service, [[part, 3]], { Status });
  expect((await demand(service, part)) ?? 0).toBe(0);
});

it("follows mass updates and orders deleted with their account", async () => {
  const { service } = setup();
  const part = await product(service);
  const buyer = await service.create("Accounts", { Account_Name: "Buyer" });
  const own = { Account_Name: { module: "Accounts", id: buyer.id } };
  const ids = [await order(service, [[part, 2]], own), await order(service, [[part, 3]], own)];
  await service.massUpdate("Sales_Orders", ids, { Status: "Cancelled" });
  expect(await demand(service, part)).toBe(0);
  await service.massUpdate("Sales_Orders", ids, { Status: "Approved" });
  expect(await demand(service, part)).toBe(5);
  await service.delete("Accounts", [buyer.id]);
  expect(await demand(service, part)).toBe(0);
  await restoreAll(service, "Accounts");
  expect(await demand(service, part)).toBe(5);
});

it("is right for a product that was in the recycle bin meanwhile", async () => {
  const { service } = setup();
  const part = await product(service);
  const id = await order(service, [[part, 6]]);
  await service.delete("Products", [part]);
  await service.update("Sales_Orders", id, { Status: "Delivered" });
  await restoreAll(service, "Products");
  expect(await demand(service, part)).toBe(0);
});

it("takes the place of a typed value with the next order, and not before", async () => {
  const { service } = setup();
  const part = await product(service, { Qty_in_Demand: 50 });
  const id = await order(service, [[part, 1]], { Status: "Delivered" });
  expect(await demand(service, part)).toBe(50);
  await service.update("Sales_Orders", id, { Status: "Created" });
  expect(await demand(service, part)).toBe(1);
});

it("changes the product as its own edit does, and only when the demand changes", async () => {
  const { service } = setup();
  const part = await product(service);
  const id = await order(service, [[part, 2]]);
  const before = (await service.get("Products", part)).fields.Modified_Time;
  await service.update("Sales_Orders", id, { Subject: "Other" });
  expect((await service.get("Products", part)).fields.Modified_Time).toBe(before);
  await service.delete("Sales_Orders", [id]);
  const { events } = await service.history.list("Products", part, { perPage: 20 });
  const changes = events.flatMap((event) =>
    event.changes.flatMap(({ apiName, old, new: next }) =>
      apiName === "Qty_in_Demand" ? [[event.kind, old, next]] : [],
    ),
  );
  expect(changes).toEqual([
    ["fields_updated", 2, 0],
    ["fields_updated", null, 2],
  ]);
});
