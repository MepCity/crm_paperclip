import { closeDb, createDb, type Database, schema } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureAccountId } from "../records/fixture/accounts/seed";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { fixtureProductId } from "../records/fixture/products/seed";
import { findSampleData, removeSampleData } from "../records/fixture/sample-data";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { listMemberIds, type OrgContext, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { readStorage } from "./storage";

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
});
const install = async (demoRecords: boolean) => {
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
};
beforeEach(() => forgetRecordStoresForTests());
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});
const service = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, listMemberIds: () => listMemberIds(ctx.orgId) });
const lead = (name: string, more = {}) => ({ Last_Name: name, Company: "C", ...more }) as never;

describe("storage", () => {
  it("counts a deleted deal without counting its internal stage history in the bin", async () => {
    await install(false);
    const { ctx } = await createTestOrganization();
    const records = service(ctx);
    const account = await records.create("Accounts", { Account_Name: "Example" });
    const deal = await records.create("Deals", {
      Deal_Name: "Example",
      Account_Name: { module: "Accounts", id: account.id },
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
    });
    expect((await readStorage(ctx)).data.modules).toEqual(
      expect.arrayContaining([expect.objectContaining({ module: "DealHistory", count: 1 })]),
    );
    await records.delete("Deals", [deal.id]);
    expect((await readStorage(ctx)).data.bin.count).toBe(1);
    const bin = await records.recycleBin.list({ page: 1, perPage: 10 });
    expect(bin.entries.map(({ module, recordId }) => [module, recordId])).toEqual([
      ["Deals", deal.id],
    ]);
  });

  it("follows deletes and the recycle bin, by module and by owner", async () => {
    await install(false);
    const { ctx } = await createTestOrganization();
    const other = await createTestOrganization();
    const member = await addAccessTestMember(ctx);
    const records = service(ctx);
    const first = await records.create("Leads", lead("A"));
    await records.create("Leads", lead("B", { Description: "x".repeat(1_000) }));
    await records.create("Leads", lead("C", { Owner: member.user.id }));
    await service(other.ctx).create("Leads", lead("Foreign"));

    const before = await readStorage(ctx);
    const leads = () => before.data.modules.find(({ module }) => module === "Leads");
    expect(before.data.count).toBe(3);
    expect(leads()).toMatchObject({ count: 3, bin: { count: 0 } });
    expect(leads()?.owners.map(({ userId, count }) => [userId, count])).toEqual([
      [ctx.userId, 2],
      [member.user.id, 1],
    ]);
    expect(before.data.bytes).toBeGreaterThan(1_000);
    expect(before.data.other.bytes).toBeGreaterThan(0);

    await records.delete("Leads", [first.id]);
    const binned = await readStorage(ctx);
    expect(binned.data).toMatchObject({ count: 3, bin: { count: 1 } });
    await records.recycleBin.empty();
    const emptied = await readStorage(ctx);
    expect(emptied.data).toMatchObject({ count: 2, bin: { count: 0, bytes: 0 } });
    expect(emptied.data.bytes).toBeLessThan(before.data.bytes);
    expect((await readStorage(other.ctx)).data.count).toBe(1);
  });

  it("measures 50,000 records quickly, and an unchanged organization at once", async () => {
    await install(false);
    const { ctx } = await createTestOrganization();
    const { id } = await service(ctx).create("Leads", lead("A", { Description: "y".repeat(500) }));
    await withOrg(ctx, (tx) =>
      tx.execute(sql`
        INSERT INTO record_store_entries
          (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
        SELECT e.organization_id, e.kind, e.module, 'copy-' || n, e.data, 2, n
        FROM record_store_entries e, generate_series(1, 49999) n
        WHERE e.organization_id = ${ctx.orgId} AND e.kind = 'record' AND e.entry_key = ${id}`),
    );
    const start = performance.now();
    const report = await readStorage(ctx);
    const first = performance.now() - start;
    await readStorage(ctx);
    const again = performance.now() - start - first;
    expect(report.data.count).toBe(50_000);
    console.info(
      `storage of 50,000 records: ${Math.round(first)} ms, again ${Math.round(again)} ms`,
    );
    expect(first).toBeLessThan(5_000);
  });
});

describe("sample data", () => {
  it("clears open activity reminders for removed samples and normal deletes only", async () => {
    await install(true);
    const { ctx } = await createTestOrganization();
    const { ctx: other } = await createTestOrganization();
    const records = service(ctx);
    const samples = await findSampleData(ctx);
    const removed = ["Calls", "Tasks", "Events"].map((module) => {
      const id = samples.modules.find((entry) => entry.module === module)?.ids[0];
      if (!id) throw new Error(`Missing sample for ${module}`);
      return { module, id };
    });
    const own = {
      module: "Tasks",
      id: (await records.create("Tasks", { Subject: "Own task" })).id,
    };
    const seedReminders = (org: OrgContext, activities: typeof removed) =>
      withOrg(org, async (tx) => {
        for (const { module, id } of activities) {
          await tx.insert(schema.activityReminders).values({
            organizationId: org.orgId,
            recordModule: module,
            recordId: id,
            slot: "test",
            dueAt: new Date(),
            outcome: "delivered",
            executedAt: new Date(),
          });
          await tx.insert(schema.notifications).values([
            {
              organizationId: org.orgId,
              recipientUserId: org.userId,
              kind: "activity_reminder",
              subject: { recordModule: module, recordId: id },
            },
            {
              organizationId: org.orgId,
              recipientUserId: org.userId,
              kind: "activity_reminder",
              subject: { recordModule: module, recordId: id },
              readAt: new Date(),
            },
          ]);
        }
      });
    const retained = (org: OrgContext) =>
      withOrg(org, async (tx) => {
        // The integration connection reads across tenants, so scope each snapshot explicitly.
        const deliveries = await tx
          .select({ recordId: schema.activityReminders.recordId })
          .from(schema.activityReminders)
          .where(eq(schema.activityReminders.organizationId, org.orgId))
          .orderBy(schema.activityReminders.recordId);
        const notices = await tx
          .select({ readAt: schema.notifications.readAt, subject: schema.notifications.subject })
          .from(schema.notifications)
          .where(eq(schema.notifications.organizationId, org.orgId))
          .orderBy(schema.notifications.id);
        return {
          deliveries: deliveries.map(({ recordId }) => recordId),
          open: notices.filter(({ readAt }) => readAt === null).map(({ subject }) => subject),
          read: notices.filter(({ readAt }) => readAt !== null).length,
        };
      });
    await seedReminders(ctx, [...removed, own]);
    await seedReminders(other, removed);
    const foreign = await retained(other);
    expect(foreign.deliveries).toEqual(removed.map(({ id }) => id).sort());
    expect(foreign.open).toHaveLength(removed.length);
    expect(foreign.read).toBe(removed.length);
    await withOrg(ctx, (tx) =>
      tx.execute(
        sql`SELECT public.clear_removed_activity_notices(ARRAY['Tasks'], ARRAY[${own.id}]::text[])`,
      ),
    );
    expect((await retained(ctx)).open).toHaveLength(4);

    await removeSampleData(ctx);
    expect(await retained(ctx)).toEqual({
      deliveries: [own.id],
      open: [{ recordModule: own.module, recordId: own.id }],
      read: 4,
    });
    await records.delete("Tasks", [own.id]);
    expect(await retained(ctx)).toEqual({ deliveries: [], open: [], read: 4 });
    expect(await retained(other)).toEqual(foreign);
  });

  it("offers only records of the seed that nobody changed or used", async () => {
    await install(true);
    const { ctx } = await createTestOrganization();
    const records = service(ctx);
    const all = await findSampleData(ctx);
    expect(all.kept).toBe(0);
    const idsOf = (data: typeof all, module: string) =>
      data.modules.find((entry) => entry.module === module)?.ids ?? [];
    expect(idsOf(all, "Leads").length).toBeGreaterThan(20);
    expect(idsOf(all, "Deals").length).toBeGreaterThan(20);

    // The user's own record, made on the first day.
    const own = await records.create("Leads", lead("Own"));
    // Changed, and changed back.
    const [touched, reverted, noted, removed, restored] = idsOf(all, "Leads");
    await records.update("Leads", touched ?? "", { Description: "mine" });
    const was = (await records.get("Leads", reverted ?? "")).fields.Description ?? null;
    await records.update("Leads", reverted ?? "", { Description: "try" });
    await records.update("Leads", reverted ?? "", { Description: was });
    await records.create("Notes", {
      Note_Content: "call them",
      Parent_Id: { module: "Leads", id: noted },
    } as never);
    await records.delete("Leads", [removed ?? ""]);
    await records.delete("Leads", [restored ?? ""]);
    const bin = await records.recycleBin.list({ perPage: 10 });
    const back = bin.entries.find(({ recordId }) => recordId === restored);
    await records.recycleBin.restore([back?.id ?? ""]);
    // A new contact of a sample account.
    const [account] = idsOf(all, "Accounts");
    await records.create("Contacts", {
      Last_Name: "Real",
      Account_Name: { module: "Accounts", id: account },
    } as never);

    const offered = await findSampleData(ctx);
    for (const id of [own.id, touched, reverted, noted, removed, restored])
      expect(idsOf(offered, "Leads")).not.toContain(id);
    expect(idsOf(offered, "Accounts")).not.toContain(account);
    expect(offered.kept).toBeGreaterThanOrEqual(6);
    expect(offered.count + offered.kept).toBe(all.count);

    const heard = vi.fn();
    const result = await removeSampleData(ctx, {
      assertEditable: async () => {},
      afterWrite: async () => {},
      afterDelete: async (event) => heard(event.module, event.ids.length),
    });
    expect(result.count).toBe(offered.count);
    expect(heard).toHaveBeenCalledWith("Leads", idsOf(offered, "Leads").length);

    // The same after a restart: what was offered is gone for good, the rest is as it was.
    forgetRecordStoresForTests();
    const after = service(ctx);
    for (const id of [own.id, touched, reverted, noted, restored])
      expect((await after.get("Leads", id ?? "")).id).toBe(id);
    expect((await after.get("Accounts", account ?? "")).id).toBe(account);
    await expect(after.get("Leads", idsOf(offered, "Leads")[0] ?? "")).rejects.toMatchObject({
      code: "not_found",
    });
    const left = await withOrg(ctx, (tx) =>
      tx.execute(sql`
        SELECT count(*) AS count FROM record_store_entries
        WHERE organization_id = ${ctx.orgId} AND kind = 'record' AND module = 'Deals'`),
    );
    expect(Number(left.rows[0]?.count)).toBe(
      idsOf(all, "Deals").length - idsOf(offered, "Deals").length,
    );
    expect((await findSampleData(ctx)).count).toBe(0);
    expect((await removeSampleData(ctx)).count).toBe(0);
  });

  it("takes the orders it removes out of the demand of products that stay", async () => {
    await install(true);
    const { ctx } = await createTestOrganization();
    const records = service(ctx);
    const product = fixtureProductId(0);
    await records.create("Sales_Orders", {
      ...{ Subject: "Real", Status: "Created" },
      Account_Name: { module: "Accounts", id: fixtureAccountId(0) },
      Ordered_Items: [
        { Product_Name: { module: "Products", id: product }, Quantity: 5, List_Price: 1 },
      ],
    } as never);
    const demand = async () => (await records.get("Products", product)).fields.Qty_in_Demand;
    expect(await demand()).toBeGreaterThan(5);
    await removeSampleData(ctx);
    expect(await demand()).toBe(5);
  });

  it("finds none in an organization that began empty", async () => {
    await install(false);
    const { ctx } = await createTestOrganization();
    await service(ctx).create("Leads", lead("Real"));
    expect(await findSampleData(ctx)).toEqual({ modules: [], count: 0, kept: 0 });
  });
});
