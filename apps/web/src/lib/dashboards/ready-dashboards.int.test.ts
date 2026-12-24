import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putModuleDefaults } from "@crm/core/access";
import type { DashboardComponent } from "@crm/core/dashboards";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { type MaskingInput, NO_MASKING } from "@crm/core/masking/model";
import type { RecordInput } from "@crm/core/records";
import { CurrencyService } from "@crm/core/records/currency-service";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listReportItems, runStoredReport } from "@/lib/definitions/reports";
import { getRecordService } from "@/lib/records";
import type { ComponentResult } from "@/modules/analytics/port";
import { GALLERY, READY_DASHBOARDS } from "@/modules/analytics/ready-made";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { runComponents } from "./dashboards";

/**
 * The ready-made dashboards and reports half past one on New Year's Day in Istanbul, when the day,
 * the month, the quarter and the year have just begun there and nowhere in UTC, against numbers
 * PostgreSQL adds up from the stored records.
 */
describe("ready-made numbers at the turn of the year", () => {
  let db: Database;
  let pool: Pool;
  let admin: OrgContext;
  /** Sees their own records only. */
  let seller: OrgContext;
  /** Sees every record, but amounts of deals only behind a mask. */
  let masked: OrgContext;
  let empty: OrgContext;
  const NOW = "2026-12-31T22:30:00Z";
  /** The last second of the old year and the first of the new one, in Istanbul. */
  const OLD = "2026-12-31T23:59:59+03:00";
  const NEW = "2027-01-01T00:00:00+03:00";

  const create = (at: string, module: string, input: Record<string, unknown>) => {
    vi.setSystemTime(new Date(at));
    return getRecordService(admin).create(module, input as RecordInput);
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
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
    const zone = { timeZone: "Europe/Istanbul", accessVersion: undefined };
    admin = { ...(await createTestOrganization()).ctx, ...zone };
    empty = { ...(await createTestOrganization()).ctx, ...zone };
    const profiles = await listProfiles(admin);
    const of = (kind: string) => profiles.find((item) => item.kind === kind)?.id ?? "";
    const { id } = await cloneProfile(admin, { sourceProfileId: of("standard"), name: "Masked" });
    seller = {
      ...(await addAccessTestMember(admin, { profile: of("standard") })).ctx,
      ...zone,
    };
    await putModuleDefaults(admin, {
      defaults: ["Leads", "Deals", "Accounts", "Tasks", "Meetings", "Calls", "Campaigns"].map(
        (module) => ({
          module,
          level: "private" as const,
        }),
      ),
    });
    masked = {
      ...(await addAccessTestMember(admin, { profile: id })).ctx,
      ...zone,
    };
    const { revision: _, ...off } = NO_MASKING;
    await saveMaskingSettings(
      admin,
      {
        ...off,
        enabled: true,
        fields: {
          Deals: {
            Amount: {
              style: "full",
              count: null,
              profiles: [of("administrator"), of("standard")],
            },
          },
        },
      } as MaskingInput,
      (await maskingSettings(admin)).revision,
    );
    const currencies = new CurrencyService(admin);
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    await currencies.add({
      ...{ isoCode: "USD", symbol: "$", ...look },
      ...{ exchangeRate: 40, isActive: true },
    });

    const mine = { Owner: seller.userId };
    for (const [at, source, own] of [
      ["2026-11-30T23:59:59+03:00", "Partner", mine],
      ["2026-12-01T00:00:00+03:00", "Partner", {}],
      ["2026-12-27T23:59:59+03:00", "Trade Show", mine],
      ["2026-12-28T00:00:00+03:00", null, {}],
      [OLD, "Partner", mine],
      [NEW, "Partner", mine],
      [NOW, "Trade Show", {}],
    ] as const)
      await create(at, "Leads", { Last_Name: at, Company: "Mep", Lead_Source: source, ...own });
    const who = await create("2025-06-01T09:00:00+03:00", "Contacts", { Last_Name: "Kaya" });
    const campaign = await create(OLD, "Campaigns", {
      ...{ Campaign_Name: "Fuar", Type: "Trade Show" },
      ...{ Actual_Cost: 10.5, Budgeted_Cost: 20, Expected_Revenue: 30 },
    });
    await create(NEW, "Campaigns", {
      ...{ Campaign_Name: "Bülten", Type: "Email" },
      ...{ Actual_Cost: 1.25, Budgeted_Cost: 2, Expected_Revenue: 3 },
    });
    const account = await create(OLD, "Accounts", { Account_Name: "Eski" });
    await create(NEW, "Accounts", { Account_Name: "Yeni", ...mine });
    for (const [at, Stage, Closing_Date, Amount, over] of [
      [OLD, "Closed Won", "2026-12-31", 100.1, mine],
      [OLD, "Closed Won", "2027-01-01", 200.2, mine],
      [NEW, "Closed Won", "2027-01-31", 20, { Currency: "USD" }],
      [NEW, "Closed Won", "2027-02-01", 7, {}],
      [NEW, "Closed Lost", "2027-01-01", 5, { Currency: "USD", ...mine }],
      [NOW, "Closed Lost", "2026-12-31", 50, {}],
      [NOW, "Qualification", "2027-01-02", 3, { Currency: "USD", ...mine }],
      [OLD, "Qualification", "2026-12-31", null, {}],
    ] as const)
      await create(at, "Deals", {
        ...{ Deal_Name: `${Stage} ${Closing_Date}`, Stage, Closing_Date, Amount, ...over },
        Account_Name: { module: "Accounts", id: account.id },
        ...(Stage === "Closed Won"
          ? { Campaign_Source: { module: "Campaigns", id: campaign.id } }
          : {}),
      });
    for (const [Status, Due_Date, over] of [
      ["Not Started", "2026-12-31", mine],
      ["Not Started", "2027-01-01", {}],
      ["Completed", "2026-12-01", {}],
    ] as const)
      await create(NEW, "Tasks", { Subject: `${Status} ${Due_Date}`, Status, Due_Date, ...over });
    for (const [at, over] of [
      ["2026-12-27T23:59:59+03:00", {}],
      ["2026-12-31T23:59:59+03:00", mine],
      ["2027-01-01T00:00:00+03:00", {}],
      ["2027-01-01T23:59:59+03:00", mine],
    ] as const)
      await create(NOW, "Calls", {
        ...{ Subject: at, Call_Type: "Outbound", Outgoing_Call_Status: "Completed" },
        ...{
          Call_Start_Time: at,
          Call_Purpose: "Demo",
          Call_Duration: "01:30",
          ...over,
          Who_Id: { module: "Contacts", id: who.id },
        },
      });
    for (const [from, to, over] of [
      ["2026-12-31T23:30:00+03:00", "2027-01-01T00:30:00+03:00", mine],
      ["2027-01-01T00:00:00+03:00", "2027-01-01T01:00:00+03:00", {}],
      ["2027-01-31T23:00:00+03:00", "2027-01-31T23:59:00+03:00", mine],
    ] as const)
      await create(NOW, "Events", {
        ...{
          Meeting_Venue__s: "In-office",
          Event_Title: from,
          Start_DateTime: from,
          End_DateTime: to,
          ...over,
        },
      });
    // Both leads of the new year become contacts; what each of them bought belongs to somebody.
    const known = await getRecordService(admin).readAll("Leads", { fields: ["Last_Name"] });
    const isNew = ({ fields }: (typeof known)[number]) =>
      [NEW, NOW].includes(String(fields.Last_Name));
    const leads = known.filter(isNew);
    expect(leads).toHaveLength(2);
    for (const [index, { id, fields }] of leads.entries()) {
      const over = fields.Last_Name === NEW ? mine : {};
      const { contactId } = await getRecordService(admin).convertLead(id, {
        account: { create: { Account_Name: `Account ${index}`, ...over } },
        contact: { create: { Last_Name: `Contact ${index}`, ...over } },
      });
      for (const [Stage, owner] of [
        ["Closed Won", {}],
        ["Qualification", mine],
        ...(fields.Last_Name === NEW ? [["Closed Won", mine] as const] : []),
      ] as const)
        await create(NOW, "Deals", {
          ...{ Deal_Name: `${Stage} ${index}`, Stage, Closing_Date: "2027-01-05", Amount: 11 },
          Contact_Name: { module: "Contacts", id: contactId },
          Account_Name: { module: "Accounts", id: account.id },
          ...owner,
        });
      await create(NOW, "Notes", {
        Note_Content: "Called",
        Parent_Id: { module: "Contacts", id: contactId },
      });
    }
    // What lies in the recycle bin counts nowhere, not even as the last step of a funnel.
    const [third] = await getRecordService(admin).readAll("Contacts", { fields: ["Last_Name"] });
    for (const [module, input] of [
      ["Leads", { Last_Name: "Deleted", Company: "Mep", Lead_Source: "Partner" }],
      ["Accounts", { Account_Name: "Deleted" }],
      [
        "Deals",
        {
          ...{ Deal_Name: "Deleted", Stage: "Closed Won", Closing_Date: "2027-01-05", Amount: 999 },
          Account_Name: { module: "Accounts", id: account.id },
          Contact_Name: { module: "Contacts", id: third?.id ?? "" },
        },
      ],
    ] as const) {
      const { id } = await create(NOW, module, input);
      await getRecordService(admin).delete(module, [id]);
    }
    for (const lead of known.filter((item) => !isNew(item)).slice(0, 3))
      await create(NOW, "Campaign_Members", {
        Campaign: { module: "Campaigns", id: campaign.id },
        Lead: { module: "Leads", id: lead.id },
        Member_Status: "Planned",
      });
    vi.setSystemTime(new Date(NOW));
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    vi.unstubAllEnvs();
    vi.useRealTimers();
    await pool?.end();
    if (db) await closeDb(db);
  });

  const part = (id: string): DashboardComponent => {
    const found = [...READY_DASHBOARDS.map(({ input }) => input), ...GALLERY]
      .flatMap(({ components }) => [...components])
      .find((item) => item.id === id);
    if (!found) throw new Error(`No component ${id}`);
    return found;
  };
  const compute = async (ctx: OrgContext, id: string): Promise<ComponentResult> => {
    const { results } = await runComponents(ctx, [part(id)], null);
    return results[0] as ComponentResult;
  };
  const owned = `($2::text IS NULL OR f->>'Owner' = $2 OR f->'Owner'->>'id' = $2)`;
  const FOUND = `WITH found AS (
    SELECT coalesce(data->'record'->'fields', data->'fields') AS f FROM record_store_entries
    WHERE organization_id = $1 AND kind = 'record' AND module = $3)`;
  /** One number, from the stored records alone. */
  async function bySql(ctx: OrgContext, module: string, amount: string | null, where: string) {
    const { rows } = await pool.query(
      `${FOUND} SELECT count(*)::int AS count, ${
        amount
          ? `sum(round((f->>'${amount}')::numeric * coalesce((f->>'Exchange_Rate')::numeric, 1), 2))::float8`
          : "count(*)::int"
      } AS amount FROM found WHERE ${owned} AND ${where}`,
      [ctx.orgId, ctx === seller ? ctx.userId : null, module],
    );
    return rows[0] as { count: number; amount: number | null };
  }
  const moment = (field: string, from: string, to: string) =>
    `((f->>'${field}')::timestamptz AT TIME ZONE 'Europe/Istanbul')::date BETWEEN '${from}' AND '${to}'`;
  const day = (field: string, from: string, to: string) =>
    `(f->>'${field}')::date BETWEEN '${from}' AND '${to}'`;
  const JANUARY = ["2027-01-01", "2027-01-31"] as const;
  const DECEMBER = ["2026-12-01", "2026-12-31"] as const;
  const YEAR = ["2027-01-01", "2027-12-31"] as const;
  const WON = "f->>'Stage' = 'Closed Won'";
  const LOST = "f->>'Stage' = 'Closed Lost'";
  const UNCONVERTED = "f->>'Converted__s' IS DISTINCT FROM 'true'";
  const OPEN = "f->>'Stage' = 'Qualification'";

  const NUMBERS: readonly [string, string, string | null, string, string?][] = [
    [
      ...(["leadsToday", "Leads", null] as const),
      moment("Created_Time", "2027-01-01", "2027-01-01"),
      moment("Created_Time", "2026-12-31", "2026-12-31"),
    ],
    [
      ...(["leadsThisWeek", "Leads", null] as const),
      moment("Created_Time", "2026-12-28", "2027-01-03"),
      moment("Created_Time", "2026-12-21", "2026-12-27"),
    ],
    [
      ...(["leadsThisMonth", "Leads", null] as const),
      moment("Created_Time", ...JANUARY),
      moment("Created_Time", ...DECEMBER),
    ],
    ["leadTargetYear", "Leads", null, moment("Created_Time", ...YEAR)],
    [
      ...(["revenueThisMonth", "Deals", "Amount"] as const),
      `${WON} AND ${day("Closing_Date", ...JANUARY)}`,
      `${WON} AND ${day("Closing_Date", ...DECEMBER)}`,
    ],
    ["revenueTargetYear", "Deals", "Amount", `${WON} AND ${day("Closing_Date", ...YEAR)}`],
    [
      ...(["lostRevenue", "Deals", "Amount"] as const),
      `${LOST} AND ${day("Closing_Date", ...JANUARY)}`,
      `${LOST} AND ${day("Closing_Date", ...DECEMBER)}`,
    ],
    ["dealsInPipeline", "Deals", null, OPEN],
    [
      ...(["dealsCreated", "Deals", null] as const),
      moment("Created_Time", ...JANUARY),
      moment("Created_Time", ...DECEMBER),
    ],
    [
      ...(["accountsThisMonth", "Accounts", null] as const),
      moment("Created_Time", ...JANUARY),
      moment("Created_Time", ...DECEMBER),
    ],
    ["openTasks", "Tasks", null, "f->>'Status' <> 'Completed'"],
    [
      "tasksOverdue",
      "Tasks",
      null,
      "f->>'Status' <> 'Completed' AND f->>'Due_Date' < '2027-01-01'",
    ],
    ["callsThisWeek", "Calls", null, moment("Call_Start_Time", "2026-12-28", "2027-01-03")],
    ["meetingsThisMonth", "Events", null, moment("Start_DateTime", ...JANUARY)],
    ["totalCampaigns", "Campaigns", null, moment("Created_Time", ...YEAR)],
    ["actualCost", "Campaigns", "Actual_Cost", moment("Created_Time", ...YEAR)],
  ];
  it.each(NUMBERS)("%s is the number of the database", async (id, module, amount, now, before) => {
    for (const ctx of [admin, seller]) {
      const result = await compute(ctx, id);
      const expected = await bySql(ctx, module, amount, now);
      expect(result).toMatchObject({ state: "ready", ...expected });
      if (before)
        expect(result).toMatchObject({ previous: await bySql(ctx, module, amount, before) });
    }
    expect((await bySql(admin, module, amount, now)).count).toBeGreaterThan(0);
  });

  it.each([
    ["topLeadSources", "Leads", null, "f->>'Lead_Source'", moment("Created_Time", ...YEAR)],
    [
      ...(["revenueByUsers", "Deals", "Amount"] as const),
      "coalesce(f->'Owner'->>'id', f->>'Owner')",
      `${WON} AND ${moment("Created_Time", ...YEAR)}`,
    ],
    ["amountByStage", "Deals", "Amount", "f->>'Stage'", "true"],
    ["callsByPurpose", "Calls", null, "f->>'Call_Purpose'", "true"],
    [
      ...(["campaignsByRevenue", "Deals", "Amount", "f->'Campaign_Source'->>'id'"] as const),
      "f->'Campaign_Source'->>'id' IS NOT NULL",
    ],
  ] as const)("%s has the groups of the database", async (id, module, amount, key, where) => {
    const { rows } = await pool.query(
      `${FOUND} SELECT DISTINCT ${key} AS key FROM found WHERE ${owned} AND ${where}`,
      [admin.orgId, null, module],
    );
    const result = await compute(admin, id);
    if (result.state !== "ready") throw new Error(JSON.stringify(result));
    const shown = result.points.filter(({ count }) => count > 0);
    expect(shown).toHaveLength(rows.length);
    for (const point of shown) {
      const own = point.key === null ? null : (point.key.split(":").at(-1) ?? point.key);
      const same = own === null ? `${key} IS NULL` : `${key} = '${own}'`;
      expect([point.count, point.amount]).toEqual(
        Object.values(await bySql(admin, module, amount, `${where} AND ${same}`)),
      );
    }
  });

  it("follows leads to contacts and to customers like the database", async () => {
    for (const ctx of [admin, seller]) {
      const { rows } = await pool.query(
        `WITH r AS (
          SELECT module, coalesce(data->'record'->>'id', data->>'id') AS id,
            coalesce(data->'record'->'fields', data->'fields') AS f
          FROM record_store_entries WHERE organization_id = $1 AND kind = 'record'),
        seen AS (SELECT * FROM r
          WHERE $2::text IS NULL OR f->>'Owner' = $2 OR f->'Owner'->>'id' = $2)
        SELECT l.f->>'Lead_Source' AS source, count(DISTINCT l.id)::int AS leads,
          count(DISTINCT l.id) FILTER (WHERE c.id IS NOT NULL)::int AS contacts,
          count(DISTINCT l.id) FILTER (WHERE d.id IS NOT NULL)::int AS customers
        FROM seen l
        LEFT JOIN seen c ON c.module = 'Contacts' AND c.id = l.f->'Converted_Contact'->>'id'
        LEFT JOIN seen d ON d.module = 'Deals' AND d.f->'Contact_Name'->>'id' = c.id
          AND d.f->>'Stage' = 'Closed Won'
        WHERE l.module = 'Leads'
          AND ((l.f->>'Created_Time')::timestamptz AT TIME ZONE 'Europe/Istanbul')::date
            BETWEEN '2027-01-01' AND '2027-12-31'
        GROUP BY 1`,
        [ctx.orgId, ctx === seller ? ctx.userId : null],
      );
      const result = await compute(ctx, "salesFunnel");
      if (result.state !== "conversion") throw new Error(JSON.stringify(result));
      const expected = rows.map((row) => [row.source, row.leads, row.contacts, row.customers]);
      expect(result.rows.map(({ key, counts }) => [key, ...counts]).sort()).toEqual(
        expected.sort(),
      );
      expect(result.totals[2]).toBeGreaterThan(0);
    }
    const own = await compute(seller, "salesFunnel");
    const all = await compute(admin, "salesFunnel");
    expect(own).not.toMatchObject({ totals: (all as { totals: unknown }).totals });
  });

  it.each([
    ["monthlyLeadsBySource", "Leads", null, "true"],
    ["monthlyLeadsByOwner", "Leads", null, "true"],
    ["leadStatusByOwner", "Leads", null, "true"],
    ["stageAmountByUsers", "Deals", "Amount", "true"],
    ["openAmountByClosing", "Deals", "Amount", OPEN],
    ["monthlyRevenueByUsers", "Deals", "Amount", WON],
    ["monthlyAccountsByOwner", "Accounts", null, "true"],
    ["callPurposeByUsers", "Calls", null, "true"],
    ["campaignsByType", "Campaigns", null, "true"],
  ] as const)("%s has every cell of the database", async (id, module, amount, where) => {
    // The definition names both groupings; the database groups by the same two fields.
    const { grouping, breakdown } = part(id);
    if (!grouping || !breakdown) throw new Error("Two groupings expected");
    const key = ({ field, unit }: typeof grouping) =>
      unit === "month"
        ? field.endsWith("_Time")
          ? `to_char((f->>'${field}')::timestamptz AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-01')`
          : `to_char((f->>'${field}')::date, 'YYYY-MM-01')`
        : `coalesce(f->'${field}'->>'id', f->>'${field}')`;
    for (const ctx of [admin, seller]) {
      const { rows } = await pool.query(
        `${FOUND} SELECT ${key(grouping)} AS a, ${key(breakdown)} AS b, count(*)::int AS count, ${
          amount
            ? `coalesce(sum(round((f->>'${amount}')::numeric * coalesce((f->>'Exchange_Rate')::numeric, 1), 2)), 0)::float8`
            : "count(*)::int"
        } AS amount FROM found WHERE ${owned} AND ${where} GROUP BY 1, 2`,
        [ctx.orgId, ctx === seller ? ctx.userId : null, module],
      );
      const result = await compute(ctx, id);
      if (result.state !== "cohort") throw new Error(JSON.stringify(result));
      const cells = result.rows.flatMap((row) =>
        row.cells.flatMap((cell, index) =>
          cell?.count
            ? [[row.key, result.columns[index]?.key ?? null, cell.count, cell.amount ?? 0]]
            : [],
        ),
      );
      const text = (list: unknown[][]) => list.map((item) => JSON.stringify(item)).sort();
      expect(text(cells)).toEqual(text(rows.map((row) => [row.a, row.b, row.count, row.amount])));
      if (ctx === admin) expect(rows.length).toBeGreaterThan(0);
    }
    if (amount) expect(await compute(masked, id)).toMatchObject({ state: "unavailable" });
  });

  it("counts the other new components like the database", async () => {
    // The current month is the last of six.
    const months = await compute(admin, "salesLastSixMonths");
    if (months.state !== "monitor") throw new Error(JSON.stringify(months));
    expect([months.months.at(0), months.months.at(-1), months.months.length]).toEqual([
      ...["2026-08-01", "2027-01-01"],
      6,
    ]);
    for (const [index, line] of months.lines.entries())
      for (const [at, month] of months.months.entries()) {
        const row = part("salesLastSixMonths").rows[index];
        if (!row) throw new Error("No line");
        const { criteria, module, measure, dateField } = row;
        const cast = dateField.endsWith("_Time")
          ? "timestamptz AT TIME ZONE 'Europe/Istanbul'"
          : "date";
        const found = await bySql(
          admin,
          module,
          measure.function === "sum" ? measure.field : null,
          `${!criteria ? "true" : row.title === "openAmount" ? OPEN : WON}
            AND to_char((f->>'${dateField}')::${cast}, 'YYYY-MM-01') = '${month}'`,
        );
        expect(line.amounts[at] ?? 0).toBe(found.amount ?? 0);
      }
    for (const [id, module, amount, where] of [
      ["untouchedLeads", "Leads", null, "f->>'Last_Activity_Time' IS NULL"],
      ["untouchedDeals", "Deals", null, `${OPEN} AND f->>'Last_Activity_Time' IS NULL`],
      ["topDealsWon", "Deals", "Amount", WON],
      ["openDealsByAmount", "Deals", "Amount", OPEN],
      ["amountByDealSource", "Deals", "Amount", "true"],
      ["checkInsThisYear", "Events", null, "f->>'Check_In_Time' IS NOT NULL"],
    ] as const)
      for (const ctx of [admin, seller]) {
        const { count, amount: sum } = await bySql(ctx, module, amount, where);
        expect(await compute(ctx, id), id).toMatchObject({ state: "ready", count, amount: sum });
      }
    // Every lead stands once per campaign it is in, and once if it is in none.
    const { rows } = await pool.query(
      `WITH r AS (
        SELECT module, coalesce(data->'record'->>'id', data->>'id') AS id,
          coalesce(data->'record'->'fields', data->'fields') AS f
        FROM record_store_entries WHERE organization_id = $1 AND kind = 'record')
      SELECT m.f->'Campaign'->>'id' AS key, count(*)::int AS count
      FROM r l LEFT JOIN r m ON m.module = 'Campaign_Members' AND m.f->'Lead'->>'id' = l.id
      WHERE l.module = 'Leads' GROUP BY 1`,
      [admin.orgId],
    );
    const result = await compute(admin, "campaignsByLeads");
    if (result.state !== "ready") throw new Error(JSON.stringify(result));
    expect(
      result.points.map(({ key, count }) => [key?.split(":").at(-1) ?? null, count]).sort(),
    ).toEqual(rows.map(({ key, count }) => [key, count]).sort());
    expect(rows).toHaveLength(2);
    // Notes stand under the day they were written, with what belongs to somebody else left out.
    const notes = await compute(admin, "notesCreatedTrend");
    if (notes.state !== "ready") throw new Error(JSON.stringify(notes));
    expect(notes.points.reduce((sum, point) => sum + (point.amount ?? 0), 0)).toBe(2);
  });

  it("tells nobody an amount that is masked for them", async () => {
    for (const id of ["revenueThisMonth", "lostRevenue", "revenueByUsers", "amountByStage"])
      expect(await compute(masked, id)).toMatchObject({ state: "unavailable" });
    const id = READY_MADE_REPORTS.find(({ input }) => input.name === "Open Deals")?.id ?? "";
    expect(await runStoredReport(masked, id)).toMatchObject({ totals: [] });
  });

  it("computes every ready-made dashboard and report without a single record", async () => {
    for (const { components } of [...READY_DASHBOARDS.map(({ input }) => input), ...GALLERY]) {
      const { results } = await runComponents(empty, components, null);
      const missing = results.filter(({ state }) => state === "unavailable");
      expect(missing.map(({ id }) => id)).toEqual(
        components.filter(({ pending }) => pending).map(({ id }) => id),
      );
    }
    // Those of an app wait until it is installed.
    const listed = (await listReportItems(empty)).filter(({ ready }) => ready);
    expect(listed.length).toBeGreaterThan(60);
    for (const { id } of listed)
      expect(await runStoredReport(empty, id), id).toMatchObject({ rowCount: 0 });
  });

  const REPORTS: readonly [string, string, string][] = [
    [
      ...(["Today's Leads", "Leads"] as const),
      `${UNCONVERTED} AND ${moment("Created_Time", "2027-01-01", "2027-01-01")}`,
    ],
    ["Leads by Source", "Leads", UNCONVERTED],
    ["Today's Sales", "Deals", `${WON} AND ${day("Closing_Date", "2027-01-01", "2027-01-01")}`],
    ["This Month Sales", "Deals", `${WON} AND ${day("Closing_Date", ...JANUARY)}`],
    ["Sales by Lead Source", "Deals", WON],
    ["Open Deals", "Deals", OPEN],
    ["Lost Deals", "Deals", LOST],
    ["Deals Closing by this Month", "Deals", day("Closing_Date", ...JANUARY)],
    ["Sales Person's Performance Report", "Deals", WON],
    ["Pipeline by Stage", "Deals", "true"],
    [
      ...(["Planned Vs Realized Meetings this Month", "Events"] as const),
      moment("Start_DateTime", ...JANUARY),
    ],
  ];
  it.each(REPORTS)("%s is the report of the database", async (name, module, where) => {
    const id = READY_MADE_REPORTS.find(({ input }) => input.name === name)?.id ?? "";
    for (const ctx of [admin, seller]) {
      const result = await runStoredReport(ctx, id);
      const { count, amount } = await bySql(
        ctx,
        module,
        module === "Deals" ? "Amount" : null,
        where,
      );
      expect(result?.rowCount).toBe(count);
      if (module !== "Deals") continue;
      expect(result?.currency).toBe("TRY");
      if (amount === null) expect(result?.totals[0] ?? null).toBeNull();
      else expect(result?.totals[0]).toBeCloseTo(amount, 6);
    }
  });

  it("adds calls and meetings up by the day and person of the database", async () => {
    const id = READY_MADE_REPORTS.find(
      ({ input }) => input.name === "Email and Activities Analytics Report",
    )?.id;
    const result = await runStoredReport(admin, id ?? "");
    const { rows } = await pool.query(
      `SELECT day::text, sum(calls)::int AS calls, sum(events)::int AS events FROM (
         SELECT ((coalesce(data->'record'->'fields', data->'fields')->>(CASE module WHEN 'Calls'
             THEN 'Call_Start_Time' ELSE 'Start_DateTime' END))::timestamptz
             AT TIME ZONE 'Europe/Istanbul')::date AS day,
           (module = 'Calls')::int AS calls, (module = 'Events')::int AS events
         FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'record' AND module IN ('Calls', 'Events')) AS found
       GROUP BY 1 ORDER BY 1 DESC`,
      [admin.orgId],
    );
    const at = (name: string) =>
      result?.aggregates.findIndex(({ field }) => field.apiName === `metric:${name}`) ?? -1;
    const found = result?.groups.map(({ key, aggregates }) => ({
      day: key,
      calls: aggregates[at("Dialled")],
      events: aggregates[at("Events")],
    }));
    expect(found?.filter(({ calls, events }) => calls || events)).toEqual(rows);
  });
});
