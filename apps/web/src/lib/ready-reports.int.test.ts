import type { OrgContext } from "@crm/core";
import { listProfiles, putModuleDefaults } from "@crm/core/access";
import type { RecordInput } from "@crm/core/records";
import { CurrencyService } from "@crm/core/records/currency-service";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { installSharerAccess } from "@crm/core/records/sharer-access";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReportResult } from "@/modules/reports/port";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { listReportItems, runStoredReport } from "./definitions/reports";
import { memberSnapshot, shareRecord } from "./record-sharing";
import { getRecordService } from "./records";

/** The reports over orders, vendors, accounts and contacts, against totals PostgreSQL adds up. */
describe("ready-made reports", () => {
  let db: Database;
  let pool: Pool;
  let admin: OrgContext;
  /** Sees the orders, vendors and accounts they own or were given, and nothing else of them. */
  let seller: OrgContext;

  const PRIVATE = ["Sales_Orders", "Purchase_Orders", "Accounts", "Vendors", "Deals", "Contacts"];
  const made: Record<string, string> = {};
  const create = async (name: string, module: string, input: Record<string, unknown>) => {
    made[name] = (await getRecordService(admin).create(module, input as RecordInput)).id;
    return made[name];
  };
  const link = (module: string, name: string) => ({ module, id: made[name] ?? "" });

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    pool = new Pool({ connectionString: url.toString() });
    url.username = "crm_app";
    url.password = "test-runtime";
    vi.stubEnv("CRM_DATABASE_URL", url.toString());
    db = createDb(url.toString());
    const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
    installRecordPersistence(
      createRecordPersistence({
        repository: async () => repository,
        demoRecords: false,
        firstUser: async (ctx) => ctx.userId,
      }),
    );
    installSharerAccess(memberSnapshot);
    admin = (await createTestOrganization()).ctx;
    const standard = (await listProfiles(admin)).find(({ kind }) => kind === "standard");
    seller = (await addAccessTestMember(admin, { profile: standard?.id })).ctx;
    await putModuleDefaults(admin, {
      defaults: PRIVATE.map((module) => ({ module, level: "private" as const })),
    });
    const currencies = new CurrencyService(admin);
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    await currencies.add({
      ...{ isoCode: "USD", symbol: "$", ...look },
      ...{ exchangeRate: 40, isActive: true },
    });

    const mine = { Owner: seller.userId };
    // Two accounts and two vendors have the same name; they are not the same.
    await create("big", "Accounts", { Account_Name: "Demir", Industry: "Education", ...mine });
    await create("twin", "Accounts", { Account_Name: "Demir", Industry: "Education" });
    await create("small", "Accounts", { Account_Name: "Çınar", ...mine });
    await create("gone", "Accounts", { Account_Name: "Gone", Industry: "Education" });
    await create("v1", "Vendors", { Vendor_Name: "Işık", ...mine });
    await create("v2", "Vendors", { Vendor_Name: "Işık" });
    await create("c1", "Contacts", {
      ...{ Last_Name: "Öz", Mailing_City: "İzmir", Email: "oz@example.test", ...mine },
      Account_Name: link("Accounts", "big"),
    });
    await create("c2", "Contacts", { Last_Name: "Ak" });

    // Orders are kept in the home currency only; the deals below have two.
    const item = (price: number) => ({ Quantity: 1, List_Price: price });
    await create("p", "Products", { Product_Name: "Part" });
    const order = (name: string, account: string, price: number, over: object = {}) =>
      create(name, "Sales_Orders", {
        ...{ Subject: name, Status: "Created", Account_Name: link("Accounts", account) },
        Ordered_Items: [{ Product_Name: link("Products", "p"), ...item(price) }],
        ...over,
      });
    await order("so1", "big", 100.1, mine);
    await order("so2", "big", 10.25, { Status: "Approved" });
    await order("so3", "twin", 0.2, mine);
    await order("so4", "small", 70, { Due_Date: "2026-12-31" });
    await order("so5", "small", 9999);

    const purchase = (name: string, vendor: string, price: number, over: object = {}) =>
      create(name, "Purchase_Orders", {
        ...{ Subject: name, Status: "Created", Vendor_Name: link("Vendors", vendor) },
        Purchase_Items: [{ Product_Name: link("Products", "p"), ...item(price) }],
        ...over,
      });
    await purchase("po1", "v1", 50, { ...mine, Contact_Name: link("Contacts", "c1") });
    await purchase("po2", "v1", 3.5, {
      Contact_Name: link("Contacts", "c2"),
      PO_Date: "2027-01-01",
    });
    await purchase("po3", "v2", 700, { Contact_Name: link("Contacts", "c2"), Status: "Delivered" });
    await purchase("po4", "v2", 8888);

    const deal = (name: string, account: string, Amount: number | null, over: object = {}) =>
      create(name, "Deals", {
        ...{ Deal_Name: name, Account_Name: link("Accounts", account), Amount },
        ...{ Stage: "Closed Won", Closing_Date: "2026-12-31", ...over },
      });
    await deal("d1", "big", 100, mine);
    await deal("d2", "big", 20, { Currency: "USD" });
    await deal("d3", "small", 5000, mine);
    await deal("d4", "twin", null, mine);
    await deal("open", "big", 77_777, { Stage: "Qualification", ...mine });
    await deal("lost", "big", 66_666, { Stage: "Closed Lost", ...mine });
    await deal("binned", "small", 55_555, mine);

    const share = (module: string, name: string) =>
      shareRecord(
        admin,
        module,
        made[name] ?? "",
        {
          ...{ type: "private", revision: null },
          members: [{ kind: "user", id: seller.userId, level: "read", related: false }],
        },
        false,
      );
    await share("Sales_Orders", "so2");
    await share("Purchase_Orders", "po3");
    await share("Deals", "d2");
    const records = getRecordService(admin);
    await records.delete("Sales_Orders", [made.so5 ?? ""]);
    await records.delete("Purchase_Orders", [made.po4 ?? ""]);
    await records.delete("Deals", [made.binned ?? ""]);
    await records.delete("Accounts", [made.gone ?? ""]);
    // A new rate is for new records only.
    await currencies.update("USD", { exchangeRate: 55 });
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    installSharerAccess(undefined);
    vi.unstubAllEnvs();
    await pool?.end();
    if (db) await closeDb(db);
  });

  const idOf = (name: string) => {
    const report = READY_MADE_REPORTS.find(({ input }) => input.name === name);
    if (!report) throw new Error(`No report ${name}`);
    return report.id;
  };
  const run = async (ctx: OrgContext, name: string): Promise<ReportResult> => {
    const result = await runStoredReport(ctx, idOf(name));
    if (!result) throw new Error(`No result of ${name}`);
    return result;
  };

  /** What the seller owns or was given; the administrator has every record. */
  const SHARED = ["so2", "po3", "d2"];
  /** Groups by a stored value, computed by the database from the stored records alone. */
  async function bySql(
    ctx: OrgContext,
    module: string,
    key: string,
    amount: string | null,
    where = "true",
  ) {
    const { rows } = await pool.query(
      `WITH found AS (
         SELECT entry_key AS id, coalesce(data->'record'->'fields', data->'fields') AS f
         FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'record' AND module = $2)
       SELECT ${key} AS key, count(*)::int AS count,
         ${
           amount
             ? `sum(round((f->>'${amount}')::numeric * coalesce((f->>'Exchange_Rate')::numeric, 1), 2))::float8`
             : "null::float8"
         } AS total
       FROM found
       WHERE ($3::text IS NULL OR f->>'Owner' = $3 OR f->'Owner'->>'id' = $3 OR id = ANY($4)) AND ${where}
       GROUP BY 1`,
      [
        ...[ctx.orgId, module, ctx === admin ? null : ctx.userId],
        SHARED.map((name) => made[name] ?? ""),
      ],
    );
    return new Map(
      rows.map((row) => [row.key as string | null, [row.count as number, row.total] as const]),
    );
  }
  const grouped = (result: ReportResult, visible: (key: string) => string = (key) => key) =>
    new Map(
      result.groups.map(({ key, count, aggregates }) => [
        key === null ? null : visible(key.split(":").at(-1) ?? key),
        [count, aggregates[0] ?? null] as const,
      ]),
    );
  const LINK = (field: string) => `f->'${field}'->>'id'`;

  const ORDERS = [
    ["Sales orders by owner", "Sales_Orders", "coalesce(f->'Owner'->>'id', f->>'Owner')"],
    ["Sales orders by status", "Sales_Orders", "f->>'Status'"],
    ["Sales orders by account", "Sales_Orders", LINK("Account_Name")],
    ["Purchase orders by status", "Purchase_Orders", "f->>'Status'"],
    ["Contacts and their purchases", "Purchase_Orders", LINK("Contact_Name")],
    ["Vendors and their purchases", "Purchase_Orders", LINK("Vendor_Name")],
    ["Vendors by amount", "Purchase_Orders", LINK("Vendor_Name")],
  ] as const;

  it.each(ORDERS)("%s: counts and totals are those of the database", async (name, module, key) => {
    const where = name.startsWith("Contacts") ? `${key} IS NOT NULL` : "true";
    const amount = name.startsWith("Vendors and") ? null : "Grand_Total";
    const all = await run(admin, name);
    const expected = await bySql(admin, module, key, amount, where);
    expect(expected.size).toBeGreaterThan(1);
    expect(grouped(all)).toEqual(expected);
    expect(all.rowCount).toBe([...expected.values()].reduce((sum, [count]) => sum + count, 0));
    if (amount) {
      const total = [...expected.values()].reduce((sum, [, one]) => sum + (one ?? 0), 0);
      expect(all.totals[0]).toBeCloseTo(total, 6);
      expect(all.currency).toBe("TRY");
    }

    // The seller: own and shared records only. A vendor they may not open has no name for them.
    const own = await run(seller, name);
    const theirs = await bySql(seller, module, key, amount, where);
    const total = (groups: typeof theirs) =>
      [...groups.values()].reduce(([a, b], [c, d]) => [a + c, b + (d ?? 0)], [0, 0]);
    const [count, sum] = total(theirs);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(all.rowCount);
    expect(own.rowCount).toBe(count);
    expect(total(grouped(own))[1]).toBeCloseTo(sum as number, 6);
  });

  it("puts the vendor with the largest total first", async () => {
    const { groups } = await run(admin, "Vendors by amount");
    const sums = groups.map(({ aggregates }) => aggregates[0] ?? 0);
    expect(sums).toEqual([700, 53.5]);
  });

  it("Key accounts: won deals only, the account with the highest total first", async () => {
    const all = await run(admin, "Key accounts");
    const won = await bySql(
      ...([admin, "Deals", LINK("Account_Name"), "Amount", "f->>'Stage' = 'Closed Won'"] as const),
    );
    expect(grouped(all)).toEqual(won);
    expect(all.groups.map(({ key, aggregates }) => [key, aggregates[0]])).toEqual([
      [`Accounts:${made.small}`, 5000],
      [`Accounts:${made.big}`, 900],
      // Won without an amount: nothing entered is not zero, and it comes last.
      [`Accounts:${made.twin}`, null],
    ]);
    const own = await run(seller, "Key accounts");
    const theirs = await bySql(
      ...([seller, "Deals", LINK("Account_Name"), "Amount", "f->>'Stage' = 'Closed Won'"] as const),
    );
    expect(own.rowCount).toBe([...theirs.values()].reduce((sum, [count]) => sum + count, 0));
    expect(own.totals).toEqual([5900]);
    expect(own.groups.at(-1)).toMatchObject({ key: "Accounts:restricted:hidden", count: 1 });
  });

  it("Accounts by industry: every account once, those without one last", async () => {
    const all = await run(admin, "Accounts by industry");
    expect(grouped(all)).toEqual(await bySql(admin, "Accounts", "f->>'Industry'", null));
    expect(all.groups.at(-1)).toMatchObject({ key: null, count: 1 });
    const own = await run(seller, "Accounts by industry");
    expect(grouped(own)).toEqual(await bySql(seller, "Accounts", "f->>'Industry'", null));
  });

  it("Contact mailing list: one line per contact in reading order", async () => {
    const all = await run(admin, "Contact mailing list");
    expect(all.rows.map(({ values }) => [values[0], values[4], values.at(-1)])).toEqual([
      ["Ak", null, null],
      ["Öz", "İzmir", "oz@example.test"],
    ]);
    expect((await run(seller, "Contact mailing list")).rows).toHaveLength(1);
  });

  it("keeps days as they were entered in every time zone, across the turn of the year", async () => {
    for (const timeZone of ["Pacific/Kiritimati", "Etc/GMT+12"]) {
      const there = { ...admin, timeZone };
      const orders = await run(there, "Sales orders by status");
      expect(orders.rows.flatMap(({ values }) => values)).toContain("2026-12-31");
      const purchases = await run(there, "Purchase orders by status");
      expect(purchases.rows.flatMap(({ values }) => values)).toContain("2027-01-01");
      // A filter on the moment of creation uses the day of the reader.
      const { rows } = await pool.query(
        `SELECT DISTINCT ((data->'fields'->>'Created_Time')::timestamptz AT TIME ZONE $2)::date::text AS day
         FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'record' AND module = 'Sales_Orders'`,
        [admin.orgId, timeZone],
      );
      expect(rows).toHaveLength(1);
      const on = (value: string) =>
        runStoredReport(there, idOf("Sales orders by status"), {
          filter: { field: "Created_Time", comparator: "equal", value },
        });
      expect((await on(rows[0].day))?.rowCount).toBe(orders.rowCount);
      const before = new Date(Date.parse(rows[0].day) - 86_400_000).toISOString().slice(0, 10);
      expect((await on(before))?.rowCount).toBe(0);
    }
  });

  it("offers every new report and folder in an organization that is already there", async () => {
    const items = await listReportItems(admin);
    for (const [name] of ORDERS) expect(items.map((item) => item.id)).toContain(idOf(name));
    expect(new Set(items.map((item) => item.systemFolder))).toEqual(
      new Set([
        ...["outreach", "meeting", "deal", "lead", "campaign", "caseSolution", "product", "quote"],
        ...["invoice", "salesMetrics", "project", "accountContact", "vendor", "salesOrder"],
        "purchaseOrder",
      ]),
    );
  });
});
