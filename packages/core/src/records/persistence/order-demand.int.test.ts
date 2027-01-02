import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { CustomizationService } from "../../customization/service";
import type { OrgContext } from "../../tenancy/types";
import { createTestOrganization } from "../../testing";
import type { FieldValue, RecordInput } from "../contract";
import { createFixtureRecordService } from "../fixture";
import { GlobalSetService } from "../fixture/global-set-service";
import { fixtureCustomizationPort } from "../fixture/metadata-projection";
import { forgetRecordStoresForTests } from "../fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "./index";
import type { NeighbourTask } from "./neighbour-probe/main";

const MIGRATION = new URL("../../../../db/migrations/0384_product_demand.sql", import.meta.url);
let admin: pg.Client;
let db: Database;
let appUrl: string;
const servers: ChildProcess[] = [];

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  appUrl = url.toString();
  db = createDb(appUrl);
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterEach(() => {
  for (const server of servers.splice(0)) server.kill();
  forgetRecordStoresForTests();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
  await admin?.end();
});

/** A second server process on the same organization. */
async function neighbour(ctx: OrgContext) {
  const child = spawn(
    process.execPath,
    [
      ...["--import", createRequire(import.meta.url).resolve("tsx")],
      fileURLToPath(new URL("./neighbour-probe/main.ts", import.meta.url)),
      JSON.stringify({ ctx, url: appUrl }),
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  servers.push(child);
  const lines = createInterface({ input: child.stdout });
  await once(lines, "line");
  return async (call: string, ...args: unknown[]) => {
    const answered = once(lines, "line");
    child.stdin.write(`${JSON.stringify({ call, args } satisfies NeighbourTask)}\n`);
    const { value, error } = JSON.parse((await answered)[0]);
    if (error) throw new Error(error);
    return value;
  };
}

async function setup() {
  const { ctx } = await createTestOrganization();
  const service = createFixtureRecordService(ctx);
  const add = async (module: string, values: RecordInput) =>
    (await service.create(module, values)).id;
  const product = await add("Products", { Product_Name: "Part", Unit_Price: 10 });
  const account = await add("Accounts", { Account_Name: "Buyer" });
  const lines = (Quantity: number, id = product) =>
    [
      { Product_Name: { module: "Products", id }, Quantity, List_Price: 10 },
    ] as unknown as FieldValue;
  const order = (Quantity: number, id = product): RecordInput => ({
    ...{ Subject: "Order", Status: "Created", Ordered_Items: lines(Quantity, id) },
    Account_Name: { module: "Accounts", id: account },
  });
  /** What the database holds. */
  const stored = async (id = product) => {
    const { rows } = await admin.query(
      `select data #> '{fields,Qty_in_Demand}' as demand from record_store_entries
        where organization_id = $1 and module = 'Products' and entry_key = $2`,
      [ctx.orgId, id],
    );
    return rows[0]?.demand;
  };
  return { ctx, service, add, product, lines, order, stored };
}

it("stores the demand of a product through the life of an order", async () => {
  const { service, add, lines, order, stored } = await setup();
  const id = await add("Sales_Orders", order(2));
  const steps = [await stored()];
  const after = async (work: Promise<unknown>) => {
    await work;
    steps.push(await stored());
  };
  await after(service.update("Sales_Orders", id, { Ordered_Items: lines(7) }));
  for (const Status of ["Cancelled", "Approved", "Delivered", "Created"])
    await after(service.update("Sales_Orders", id, { Status }));
  await after(service.delete("Sales_Orders", [id]));
  const { entries } = await service.recycleBin.list({ module: "Sales_Orders" });
  await after(service.recycleBin.restore(entries.map((entry) => entry.id)));
  expect(steps).toEqual([2, 7, 0, 7, 0, 7, 0, 7]);
}, 60_000);

it("adds up what two servers order of one product at once", async () => {
  const { ctx, service, lines, order, stored } = await setup();
  const other = await neighbour(ctx);
  const made = await Promise.all(
    [1, 2, 3, 4, 5].flatMap((quantity) => [
      service.create("Sales_Orders", order(quantity)),
      ...(quantity === 1 ? [other("create", "Sales_Orders", order(100))] : []),
    ]),
  );
  expect(await stored()).toBe(115);
  const [own, theirs] = made as { id: string }[];
  await Promise.all([
    service.update("Sales_Orders", own?.id ?? "", { Ordered_Items: lines(10) }),
    other("update", "Sales_Orders", theirs?.id, { Status: "Cancelled" }),
  ]);
  expect(await stored()).toBe(24);
}, 60_000);

it("stores a replaced status and the demand together or not at all, for every server", async () => {
  const { ctx, service, add, product, order, stored } = await setup();
  const id = await add("Sales_Orders", order(7));
  const other = await neighbour(ctx);
  const customization = new CustomizationService(ctx, fixtureCustomizationPort(), true);
  const { fields, revision } = await service.getModuleProjection("Sales_Orders");
  const status = fields.find(({ apiName }) => apiName === "Status");
  const names = (status?.picklist ?? []).map(({ storedValue }) => storedValue);
  const set = await new GlobalSetService(ctx, undefined, { usesOf: async () => [] }).create({
    name: "States",
    values: names.filter((name) => name !== "Created").map((label) => ({ label })),
  });
  const command = {
    ...{ type: "field.patch" as const, fieldId: status?.id ?? "" },
    properties: { globalSet: set },
    replaceValues: { Created: "Cancelled" },
  };
  const replace = () =>
    customization.execute("Sales_Orders", { expectedRevision: revision, command }, ["field.patch"]);
  const seen = async (read: (module: string, id: string) => Promise<unknown>) => {
    const values: unknown[] = [];
    for (const [module, key, name] of [
      ["Sales_Orders", id, "Status"],
      ["Products", product, "Qty_in_Demand"],
    ] as const)
      values.push(((await read(module, key)) as { fields: RecordInput }).fields[name]);
    return values;
  };
  const here = () => seen((module, key) => service.get(module, key));
  const there = () => seen((module, key) => other("get", module, key));
  expect(await there()).toEqual(["Created", 7]);
  await admin.query(`
    create function refuse_demand() returns trigger language plpgsql as
      $$ begin raise exception 'refused'; end $$;
    create trigger refuse_demand before insert or update on record_store_entries
      for each row when (new.module = 'Products') execute function refuse_demand()`);
  try {
    await expect(replace()).rejects.toThrow();
  } finally {
    await admin.query("drop function refuse_demand() cascade");
  }
  expect([await here(), await there(), await stored()]).toEqual([
    ["Created", 7],
    ["Created", 7],
    7,
  ]);
  await replace();
  expect([await here(), await there(), await stored()]).toEqual([
    ["Cancelled", 0],
    ["Cancelled", 0],
    0,
  ]);
}, 60_000);

it("corrects what was stored before, also for a server that is running", async () => {
  const { ctx, service, add, product, order, stored } = await setup();
  const part = (name: string, more: RecordInput = {}) =>
    add("Products", { Product_Name: name, Unit_Price: 10, ...more });
  const [closed, typed, never, gone] = [
    await part("Closed"),
    await part("Typed", { Qty_in_Demand: 50 }),
    await part("Never"),
    await part("Gone"),
  ];
  await add("Sales_Orders", order(1.5));
  await add("Sales_Orders", { ...order(2), Status: "Approved" });
  await add("Sales_Orders", { ...order(4, closed), Status: "Delivered" });
  await add("Sales_Orders", order(6, gone));
  await service.delete("Sales_Orders", [await add("Sales_Orders", order(8))]);
  await service.delete("Products", [gone]);
  const spoil = (id: string, demand: number) =>
    admin.query(
      `update record_store_entries set data = jsonb_set(data, '{fields,Qty_in_Demand}', $3::jsonb)
        where organization_id = $1 and module = 'Products' and entry_key = $2`,
      [ctx.orgId, id, String(demand)],
    );
  await spoil(product, 30);
  await spoil(closed, 4);
  await spoil(gone, 9);
  const revision = async () =>
    Number(
      (
        await admin.query("select revision from record_store_heads where organization_id = $1", [
          ctx.orgId,
        ])
      ).rows[0].revision,
    );
  const before = await revision();
  const migrate = async () => {
    await admin.query("begin");
    await admin.query(readFileSync(MIGRATION, "utf8"));
    await admin.query("commit");
  };
  await migrate();
  const demands: unknown[] = [];
  for (const id of [product, closed, typed, never, gone]) demands.push(await stored(id));
  expect(demands).toEqual([3.5, 0, 50, null, 6]);
  expect((await service.get("Products", product)).fields.Qty_in_Demand).toBe(3.5);
  expect(await revision()).toBe(before + 1);
  await migrate();
  expect(await revision()).toBe(before + 1);
}, 60_000);
