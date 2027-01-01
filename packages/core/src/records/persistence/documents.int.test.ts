import { randomUUID } from "node:crypto";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listProfiles } from "../../access";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
} from "../../customization/test-fields";
import { fieldRestrictions, maskingSettings, saveMaskingSettings } from "../../masking";
import { NO_MASKING } from "../../masking/model";
import { withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { createTestOrganization } from "../../testing";
import type { RecordInput } from "../contract";
import { createFixtureRecordService, createFixtureRecycleBinService } from "../fixture";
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

it("reads what every profile is kept from, without administrators", async () => {
  const { ctx } = await createTestOrganization();
  const secret: NewField = {
    ...{ ...fieldBase, apiName: "Secret", label: "Secret" },
    ...{ dataType: "text", maxLength: 20 },
  };
  for (const module of ["Quotes", "Sales_Orders"]) await addTestFields(ctx, module, [secret]);
  const profiles = await listProfiles(ctx);
  const idOf = (kind: string) => profiles.find((profile) => profile.kind === kind)?.id ?? "";
  const hide = (profileId: string, module: string) =>
    withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO access_field_permissions
        (organization_id, profile_id, module, field_api_name, access)
        VALUES (${ctx.orgId}, ${profileId}, ${module}, 'Secret', 'hidden')`),
    );
  await hide(idOf("administrator"), "Sales_Orders");
  await hide(idOf("standard"), "Quotes");
  expect(await fieldRestrictions(ctx)).toEqual({
    masked: undefined,
    hidden: [{ module: "Quotes", field: "Secret", profileId: idOf("standard") }],
  });
  const convert = async () => {
    const { id } = await quote(ctx, { Secret: "s1" });
    forgetRecordStoresForTests();
    const records = createFixtureRecordService(ctx, {
      fieldRestrictions: () => fieldRestrictions(ctx),
    });
    const order = await records.convertDocument("Quotes", id, "Sales_Orders");
    return (await stored(ctx).get("Sales_Orders", order)).fields.Secret ?? null;
  };
  expect(await convert()).toBeNull();
  await hide(idOf("standard"), "Sales_Orders");
  expect(await convert()).toBe("s1");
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

describe("a document that comes back from the recycle bin", () => {
  const bin = (ctx: OrgContext) => {
    forgetRecordStoresForTests();
    return createFixtureRecycleBinService(ctx);
  };
  const entriesOf = async (ctx: OrgContext, ...records: string[]) => {
    const { entries } = await bin(ctx).list({ perPage: 100 });
    return records.map((id) => entries.find(({ recordId }) => recordId === id)?.id ?? id);
  };
  const restore = async (ctx: OrgContext, ...records: string[]) =>
    bin(ctx).restore(await entriesOf(ctx, ...records));
  const refused = (field: string) => ({
    code: "validation",
    fieldErrorTexts: { [field]: [{ key: "sourceConvertedAgain" }] },
  });
  const live = async (ctx: OrgContext, module: string) =>
    (await stored(ctx).readAll(module, { fields: ["id"] })).map(({ id }) => id).sort();

  it.each(["order", "invoice"] as const)(
    "is refused while its source has another %s",
    async (made) => {
      const { ctx } = await createTestOrganization();
      const { id } = await quote(ctx);
      const order = () => stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
      const source = made === "order" ? id : await order();
      const [module, field] =
        made === "order" ? ["Sales_Orders", "Quote_Name"] : ["Invoices", "Sales_Order"];
      const convert = () =>
        made === "order"
          ? order()
          : stored(ctx).convertDocument("Sales_Orders", source, "Invoices");
      const first = await convert();
      await stored(ctx).delete(module as string, [first]);
      const second = await convert();
      await expect(restore(ctx, first)).rejects.toMatchObject(refused(field as string));
      expect(await live(ctx, module as string)).toEqual([second]);
      // Both wait in the bin, deleted one by one: one may come back, two may not.
      await stored(ctx).delete(module as string, [second]);
      await expect(restore(ctx, first, second)).rejects.toMatchObject(refused(field as string));
      expect(await live(ctx, module as string)).toEqual([]);
      await restore(ctx, first);
      expect(await live(ctx, module as string)).toEqual([first]);
    },
  );

  it("stops what would come back with it, and leaves everything in the bin", async () => {
    const { ctx } = await createTestOrganization();
    const { id } = await quote(ctx);
    const first = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    const buyer = await stored(ctx).create("Accounts", { Account_Name: "Other buyer" });
    const Account_Name = { module: "Accounts", id: buyer.id };
    await stored(ctx).update("Sales_Orders", first, { Account_Name } as RecordInput);
    await stored(ctx).delete("Accounts", [buyer.id]);
    expect(await live(ctx, "Sales_Orders")).toEqual([]);
    const second = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    await expect(restore(ctx, buyer.id)).rejects.toMatchObject(refused("Quote_Name"));
    await expect(stored(ctx).get("Accounts", buyer.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await stored(ctx).delete("Sales_Orders", [second]);
    await restore(ctx, buyer.id);
    expect(await live(ctx, "Sales_Orders")).toEqual([first]);
  });

  it("comes back with the other one it was deleted with, unless a third is in use", async () => {
    const { ctx } = await createTestOrganization();
    const { id } = await quote(ctx);
    const buyer = await stored(ctx).create("Accounts", { Account_Name: "Other buyer" });
    const Account_Name = { module: "Accounts", id: buyer.id };
    const first = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    await stored(ctx).update("Sales_Orders", first, { Account_Name } as RecordInput);
    const { Subject, Ordered_Items } = (await stored(ctx).get("Sales_Orders", first)).fields;
    const second = await stored(ctx).create("Sales_Orders", {
      ...{ Subject, Ordered_Items, Account_Name, Status: "Created" },
      Quote_Name: { module: "Quotes", id },
    } as RecordInput);
    const both = [first, second.id].sort();
    await stored(ctx).delete("Accounts", [buyer.id]);
    expect(await live(ctx, "Sales_Orders")).toEqual([]);
    const third = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    await expect(restore(ctx, buyer.id)).rejects.toMatchObject(refused("Quote_Name"));
    expect(await live(ctx, "Sales_Orders")).toEqual([third]);
    // The same when the third one comes back from a deletion of its own.
    await stored(ctx).delete("Sales_Orders", [third]);
    await expect(restore(ctx, buyer.id, third)).rejects.toMatchObject(refused("Quote_Name"));
    expect(await live(ctx, "Sales_Orders")).toEqual([]);
    await restore(ctx, buyer.id);
    expect(await live(ctx, "Sales_Orders")).toEqual(both);
  });

  it("comes back with another one that was chosen for the same deletion", async () => {
    const { ctx } = await createTestOrganization();
    const { id } = await quote(ctx);
    const first = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    const { Subject, Account_Name, Ordered_Items } = (await stored(ctx).get("Sales_Orders", first))
      .fields;
    const second = await stored(ctx).create("Sales_Orders", {
      ...{ Subject, Ordered_Items, Account_Name, Status: "Created" },
      Quote_Name: { module: "Quotes", id },
    } as RecordInput);
    await stored(ctx).delete("Sales_Orders", [first, second.id]);
    await restore(ctx, first, second.id);
    expect(await live(ctx, "Sales_Orders")).toEqual([first, second.id].sort());
  });

  it("does not mind links made by hand between live documents or documents without a source", async () => {
    const { ctx } = await createTestOrganization();
    const { id } = await quote(ctx);
    const order = await stored(ctx).convertDocument("Quotes", id, "Sales_Orders");
    const { fields } = await stored(ctx).get("Sales_Orders", order);
    const { Subject, Account_Name, Ordered_Items } = fields;
    const own = { Subject, Account_Name, Ordered_Items, Status: "Created" } as RecordInput;
    const other = await stored(ctx).create("Sales_Orders", own);
    const Quote_Name = { module: "Quotes", id };
    await stored(ctx).update("Sales_Orders", other.id, { Quote_Name } as RecordInput);
    const free = await stored(ctx).create("Sales_Orders", own);
    await stored(ctx).delete("Sales_Orders", [free.id]);
    await restore(ctx, free.id);
    expect(await live(ctx, "Sales_Orders")).toEqual([order, other.id, free.id].sort());
  });
});
