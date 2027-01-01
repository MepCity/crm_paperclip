import { randomUUID } from "node:crypto";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "../../customization/test-fields";
import { maskingSettings, saveMaskingSettings } from "../../masking";
import { NO_MASKING } from "../../masking/model";
import type { OrgContext } from "../../tenancy/types";
import { createTestOrganization } from "../../testing";
import type { RecordInput } from "../contract";
import { createFixtureRecordService } from "../fixture";
import { forgetRecordStoresForTests } from "../fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "./index";

let db: Database;
let repository: RecordStoreRepository;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
});
beforeEach(() => {
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

/** A service that reads what the database holds. */
const stored = (ctx: OrgContext) => {
  forgetRecordStoresForTests();
  return createFixtureRecordService(ctx);
};
async function quote(ctx: OrgContext, more: RecordInput = {}) {
  const records = stored(ctx);
  const account = await records.create("Accounts", { Account_Name: "Buyer" });
  const product = await records.create("Products", { Product_Name: randomUUID(), Unit_Price: 10 });
  const { id } = await records.create("Quotes", {
    Subject: "Agreed",
    Account_Name: { module: "Accounts", id: account.id },
    Quoted_Items: [
      { Product_Name: { module: "Products", id: product.id }, Quantity: 4, List_Price: 10 },
    ],
    ...more,
  } as RecordInput);
  return { id, account: account.id, product: product.id };
}

it("stores the own fields that a converted document takes over", async () => {
  const { ctx } = await createTestOrganization();
  const way = (...names: string[]): NewField => ({
    ...fieldBase,
    apiName: "Way",
    label: "Way",
    dataType: "picklist",
    picklist: fieldOptions(...names),
  });
  const memo: NewField = { ...fieldBase, apiName: "Memo", label: "Memo", dataType: "textarea" };
  const options = { Quotes: ["road", "sea"], Sales_Orders: ["road", "sea"], Invoices: ["road"] };
  for (const [module, names] of Object.entries(options))
    await addTestFields(ctx, module, [memo, way(...names)]);
  const { id } = await quote(ctx, { Memo: "two\nlines", Way: "sea" });
  const order = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
  expect((await stored(ctx).get("Sales_Orders", order)).fields).toMatchObject({
    Memo: "two\nlines",
    Way: "sea",
  });
  const invoice = await stored(ctx).convertDocument("Sales_Orders", order, "Invoices");
  expect((await stored(ctx).get("Invoices", invoice)).fields).toMatchObject({
    Memo: "two\nlines",
    Way: null,
  });
});

it("asks to mask an own field also where a conversion copies it", async () => {
  const { ctx } = await createTestOrganization();
  const secret: NewField = {
    ...{ ...fieldBase, apiName: "Secret", label: "Secret" },
    ...{ dataType: "text", maxLength: 20 },
  };
  for (const module of ["Quotes", "Sales_Orders"]) await addTestFields(ctx, module, [secret]);
  const { revision: _, ...none } = NO_MASKING;
  const rule = { style: "full" as const, count: null, profiles: [] };
  const save = async (fields: Record<string, Record<string, typeof rule>>) =>
    saveMaskingSettings(
      ctx,
      { ...none, enabled: true, fields },
      (await maskingSettings(ctx)).revision,
    );
  const Quotes = { Secret: rule };
  await expect(save({ Quotes })).rejects.toMatchObject({
    fieldErrorTexts: { "Quotes.Secret": [{ key: "maskingCopy" }] },
  });
  await save({ Quotes, Sales_Orders: { Secret: rule } });
});

it("keeps two converted orders and their invoices apart", async () => {
  const { ctx } = await createTestOrganization();
  const pairs: { order: string; invoice: string }[] = [];
  for (const Subject of ["First", "Second"]) {
    const { id } = await quote(ctx, { Subject });
    const order = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    const invoice = await stored(ctx).convertDocument("Sales_Orders", order, "Invoices");
    pairs.push({ order, invoice });
  }
  const [first, second] = pairs.map(({ order }) => order) as [string, string];
  const merge = { masterId: first, duplicateIds: [second], values: {} };
  const refusal = { code: "forbidden", messageKey: "mergeUnsupported" };
  await expect(stored(ctx).merge("Sales_Orders", merge)).rejects.toMatchObject(refusal);
  await expect(stored(ctx).deduplicate("Sales_Orders", ["Status"])).rejects.toMatchObject(refusal);
  for (const { order, invoice } of pairs)
    expect((await stored(ctx).get("Invoices", invoice)).fields.Sales_Order).toMatchObject({
      id: order,
    });
});
