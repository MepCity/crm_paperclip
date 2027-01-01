import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cloneProfile, listProfiles, updateProfile } from "../access";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "../format";
import type { ProgramInput } from "../partners/model";
import { createPartnerPrograms, partnerMergeObserver } from "../partners/programs";
import { createPartnerRegistrations } from "../partners/registrations";
import { createFixtureRecordService } from "../records/fixture";
import { CurrencyService } from "../records/fixture/currency-service";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { setOrganizationTimeZone, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import type { PartnerScope, PlanInput } from "./model";
import { Incentives } from "./service";

// Merges of every module are still stored from before only some of them could be merged.
vi.mock("../records/merge-modules", () => ({ canMergeRecords: () => true }));

let db: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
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

const DAY = 86_400_000;
/** The day of the organization, which the plans go by. */
const dayAt = (time: number) => zonedDay(time, DEFAULT_ORGANIZATION_TIME_ZONE);
const ago = (days: number) => dayAt(Date.now() - days * DAY);
const tierId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BRONZE, GOLD] = [tierId(1), tierId(2)] as const;
const link = (id: string) => ({ module: "Partner_Companies", id });
const program = (name: string): ProgramInput => ({
  name,
  description: "",
  kind: "tiered",
  cycle: "month",
  startMonth: 1,
  stayCycles: 1,
  tiers: [
    { id: BRONZE, name: "Bronze", match: "all", requirements: [] },
    { id: GOLD, name: "Gold", match: "all", requirements: [] },
  ],
  benefits: [],
});

/** Two partners, North in Gold and South in Bronze, since forty days. */
async function setup() {
  const { ctx: admin } = await createTestOrganization();
  await installTestApps(admin, "prm", "incentives");
  const boss = (await addAccessTestMember(admin)).ctx;
  const seller = (await addAccessTestMember(admin)).ctx;
  const clock = { now: new Date() };
  const service = new Incentives({ now: () => clock.now });
  const observers = [service.observer(admin), partnerMergeObserver(admin)];
  const records = createFixtureRecordService(admin, {
    system: true,
    listMemberIds: async () => [admin, boss, seller].map((ctx) => ctx.userId),
    writeObserver: {
      async assertEditable() {},
      async afterWrite(write) {
        for (const observer of observers) await observer.afterWrite(write);
      },
    },
  });
  const company = async (name: string) =>
    (
      await records.create("Partner_Companies", {
        Partner_Company_Name: name,
        Partner_Status: "Qualified",
        Email: "partner@example.test",
      })
    ).id;
  const north = await company("North");
  const south = await company("South");
  const time = { now: new Date(Date.now() - 40 * DAY) };
  const programs = createPartnerPrograms({ now: () => time.now });
  const resellers = await programs.save(admin, null, program("Resellers"));
  await programs.addPartners(admin, resellers, GOLD, [north]);
  await programs.addPartners(admin, resellers, BRONZE, [south]);

  const account = await records.create("Accounts", { Account_Name: "Firm" } as never);
  const deal = (partner: string | null, Amount: number, extra: Record<string, unknown> = {}) =>
    records.create("Deals", {
      Deal_Name: `Deal ${Amount}`,
      Account_Name: { module: "Accounts", id: account.id },
      Partner_Company: partner && link(partner),
      Owner: seller.userId,
      Stage: "Closed Won",
      Closing_Date: dayAt(Date.now()),
      Amount,
      ...extra,
    } as never);
  const plan = (changes: Partial<PlanInput> = {}, percent = 10): PlanInput => ({
    name: "Reseller commission",
    code: "R-1",
    description: "",
    type: "transaction",
    basis: "total",
    event: {
      module: "Deals",
      when: "both",
      criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as never,
      dateField: "Closing_Date",
      recipientField: "Partner_Company",
      amountField: "Amount",
      itemsField: null,
      itemAmount: "Net_Total",
    },
    adjustment: { days: 60, from: "event", clawback: { kind: "unmet" }, clawbackApproval: true },
    quota: null,
    sets: [
      {
        name: "",
        products: null,
        structure: { kind: "fixed", value: "percent", amount: percent, tiers: [] },
      },
    ],
    recipients: [],
    partners: { kind: "program", programId: resellers, tiers: [] },
    approval: {
      steps: [{ kind: "user", id: boss.userId, mode: "any" }],
      method: "all",
      order: "sequential",
      allowSelf: false,
    },
    from: ago(60),
    to: ago(-200),
    ...changes,
  });
  const start = async (input: PlanInput) => {
    const id = await service.savePlan(admin, null, input);
    expect(await service.activate(admin, id, { overlap: true })).toEqual({ overlaps: [] });
    return id;
  };
  const follow = () => service.follow(admin.orgId);
  const all = async () => (await service.commissions(admin, { who: "partners", all: true })).rows;
  const earned = async (name: string) =>
    (await all()).filter(({ recipient }) => recipient.name === name).map((row) => row.earned);
  const approveAll = async () => {
    for (const { id, round } of (await service.approvals(boss, "partners")).rows)
      await service.decide(boss, id, { round, decision: "approve" });
  };
  /** Changes a running plan as a person does in the wizard. */
  const change = async (id: string, changes: Partial<PlanInput>) => {
    const { version, state: _s, history: _h, id: _i, ...stored } = await service.plan(admin, id);
    await service.savePlan(admin, id, { ...stored, ...changes }, version);
  };
  return {
    ...{ admin, boss, seller, records, company, north, south, programs, resellers, time, clock },
    ...{ service, deal, plan, start, follow, all, earned, approveAll, change },
  };
}

describe("commissions of partners", () => {
  it("earn by a program, from approval to payment, clawback included", async () => {
    const world = await setup();
    const { admin, boss, records, company, north, south, service, deal, plan } = world;
    const outsider = await company("Outsider");
    await world.start(plan());
    const { id } = await deal(north, 1_000);
    await deal(south, 333.33);
    await deal(outsider, 700);
    await deal(null, 900);
    await world.follow();
    await world.follow();
    expect(await world.earned("North")).toEqual([100]);
    expect(await world.earned("South")).toEqual([33.33]);
    expect(await world.all()).toHaveLength(2);

    expect((await service.approvals(boss, "partners")).count).toBe(2);
    await world.approveAll();
    await records.update("Deals", id, { Amount: 1_500 } as never);
    await world.follow();
    await world.approveAll();
    const payments = await service.payments(admin, undefined, "partners");
    expect(payments.map(({ amount }) => amount).sort((a, b) => a - b)).toEqual([33.33, 50, 100]);
    const hundred = payments.find(({ amount }) => amount === 100);
    await service.setPaid(admin, [hundred?.id ?? ""], { paid: true, note: "May" });
    expect(await service.summary(admin, { who: "partners" })).toMatchObject({
      earned: 183.33,
      paid: 100,
      open: 83.33,
      byPerson: [
        { id: north, name: "North", earned: 150, paid: 100, open: 50 },
        { id: south, name: "South", earned: 33.33 },
      ],
    });

    // A deal that is lost again gives everything back, by an amount of its own.
    await records.update("Deals", id, { Stage: "Closed Lost" } as never);
    await world.follow();
    await world.approveAll();
    const row = (await world.all()).find(({ recipient }) => recipient.id === north);
    expect(row).toMatchObject({ earned: 0, approved: 0 });
    const view = await service.commission(admin, row?.id ?? "");
    expect(view.entries.map(({ kind, amount }) => [kind, amount])).toEqual([
      ["earning", 100],
      ["adjustment", 50],
      ["clawback", -150],
    ]);
  });

  it("runs a plan of a single day on that day of the organization", async () => {
    const world = await setup();
    const { admin, service, clock, plan } = world;
    for (const [timeZone, now, today, other] of [
      ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11", "2026-11-10"],
      ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10", "2026-11-09"],
    ] as const) {
      await setOrganizationTimeZone(admin, { timeZone });
      clock.now = new Date(now);
      const start = async (day: string) => {
        const code = `${timeZone.slice(0, 2)}-${day}`;
        const input = plan({ code, name: code, from: day, to: day });
        const id = await service.savePlan(admin, null, input);
        return () => service.activate(admin, id, { overlap: true });
      };
      await expect((await start(other))()).rejects.toMatchObject({
        fieldErrors: { calendar: expect.anything() },
      });
      expect(await (await start(today))()).toEqual({ overlaps: [] });
    }
  });

  it("pays by the tier of the day of the sale, whatever the tier is later", async () => {
    const world = await setup();
    const { admin, records, programs, resellers, north, service, deal, plan, time } = world;
    const scope = (tier: string): PartnerScope => ({
      kind: "program",
      programId: resellers,
      tiers: [tier],
    });
    // Two tiers of a program never pay the same sale, so there is nothing to warn of.
    await world.start(plan({ partners: scope(GOLD) }, 10));
    const bronze = await service.savePlan(
      admin,
      null,
      plan({ name: "Bronze", code: "B", partners: scope(BRONZE) }, 5),
    );
    expect(await service.activate(admin, bronze)).toEqual({ overlaps: [] });

    const { id } = await deal(north, 1_000, { Closing_Date: ago(20) });
    // Lowered ten days ago, before anything was worked out.
    time.now = new Date(Date.now() - 10 * DAY);
    await programs.decide(admin, resellers, north, { from: GOLD, to: BRONZE, note: "" });
    await deal(north, 2_000, { Closing_Date: ago(3) });
    await world.follow();
    expect((await world.earned("North")).sort((a, b) => a - b)).toEqual([100, 100]);
    expect((await world.all()).map((row) => [row.plan.code, row.earned]).sort()).toEqual([
      ["B", 100],
      ["R-1", 100],
    ]);
    // The sale moves to a day in the lower tier: one plan takes back what the other pays.
    await records.update("Deals", id, { Closing_Date: ago(2) } as never);
    await world.follow();
    const of = (await world.all()).filter(({ record }) => record?.id === id);
    expect(of.map((row) => [row.plan.code, row.earned]).sort()).toEqual([
      ["B", 50],
      ["R-1", 0],
    ]);
  });

  it("moves to the partner a deal is given to, unless the first was settled", async () => {
    const world = await setup();
    const { records, north, south, deal, plan, clock } = world;
    await world.start(plan({ adjustment: { ...plan().adjustment, days: 10 } }));
    const moved = await deal(north, 1_000);
    const settled = await deal(north, 2_000);
    await world.follow();
    await records.update("Deals", moved.id, { Partner_Company: link(south) } as never);
    await world.follow();
    expect((await world.earned("North")).sort((a, b) => a - b)).toEqual([0, 200]);
    expect(await world.earned("South")).toEqual([100]);
    clock.now = new Date(clock.now.getTime() + 12 * DAY);
    await records.update("Deals", settled.id, { Partner_Company: link(south) } as never);
    await world.follow();
    expect((await world.earned("North")).sort((a, b) => a - b)).toEqual([0, 200]);
    expect(await world.earned("South")).toEqual([100]);
  });

  it("keeps earlier sales of a partner that leaves, and earns nothing new for it", async () => {
    const world = await setup();
    const { admin, records, programs, resellers, north, south, deal, plan, time } = world;
    await world.start(plan());
    const { id } = await deal(north, 1_000, { Closing_Date: ago(20) });
    await deal(south, 1_000, { Closing_Date: ago(20) });
    await world.follow();
    time.now = new Date(Date.now() - 10 * DAY);
    await programs.setPartnerStatus(admin, resellers, north, "inactive");
    await programs.removePartner(admin, resellers, south);
    await deal(north, 5_000);
    await deal(south, 5_000);
    // Still balanced: the sale is of a day on which it was a partner.
    await records.update("Deals", id, { Amount: 1_200 } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([120]);
    expect(await world.earned("South")).toEqual([100]);
    await records.update("Deals", id, { Stage: "Closed Lost" } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([0]);
  });

  it("rests while the program is inactive, and the program cannot be removed", async () => {
    const world = await setup();
    const { admin, records, programs, resellers, north, deal, plan } = world;
    await world.start(plan());
    const { id } = await deal(north, 1_000);
    await world.follow();
    await programs.setStatus(admin, resellers, "inactive");
    await deal(north, 3_000);
    await records.update("Deals", id, { Amount: 1_100 } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([110]);
    await expect(programs.remove(admin, resellers)).rejects.toMatchObject({ code: "conflict" });
    await programs.setStatus(admin, resellers, "active");
    await world.follow();
    expect((await world.earned("North")).sort((a, b) => a - b)).toEqual([110, 300]);
  });

  it("goes on with the company that others were merged into", async () => {
    const world = await setup();
    const { admin, records, company, north, south, service, deal, plan } = world;
    const third = await company("Third");
    await world.start(plan());
    const { id } = await deal(south, 1_000);
    await deal(north, 500);
    await world.follow();
    await world.approveAll();
    await records.merge("Partner_Companies", {
      masterId: north,
      duplicateIds: [south],
      values: {},
    });
    await expect
      .poll(async () => {
        await world.follow();
        return (await world.all()).map(({ recipient }) => recipient.id);
      })
      .toEqual([north, north]);
    // Nothing was taken back or paid a second time.
    expect((await service.payments(admin, undefined, "partners")).map((p) => p.amount)).toEqual(
      expect.arrayContaining([100, 50]),
    );
    expect(await service.summary(admin, { who: "partners" })).toMatchObject({
      earned: 150,
      byPerson: [{ id: north, name: "North", earned: 150 }],
      open: 150,
    });
    expect(
      (await service.commissions(admin, { who: "partners", person: north, all: true })).count,
    ).toBe(2);
    await records.update("Deals", id, { Amount: 2_000 } as never);
    await world.follow();
    expect((await world.earned("North")).sort((a, b) => a - b)).toEqual([50, 200]);
    // And on to a third one.
    await records.merge("Partner_Companies", {
      masterId: third,
      duplicateIds: [north],
      values: {},
    });
    await expect
      .poll(async () => {
        await world.follow();
        return (await world.earned("Third")).sort((a, b) => a - b);
      })
      .toEqual([50, 200]);
  });

  it("leaves what a deleted company earned as it is", async () => {
    const world = await setup();
    const { admin, records, north, service, deal, plan } = world;
    await world.start(plan());
    const { id } = await deal(north, 1_000);
    await world.follow();
    await world.approveAll();
    await records.delete("Partner_Companies", [north]);
    await records.update("Deals", id, { Stage: "Closed Lost" } as never);
    await world.follow();
    expect(await world.all()).toMatchObject([{ recipient: { name: "North" }, earned: 100 }]);
    const [payment] = await service.payments(admin, undefined, "partners");
    await service.setPaid(admin, [payment?.id ?? ""], { paid: true });
    expect(await service.summary(admin, { who: "partners" })).toMatchObject({ paid: 100 });
  });

  it("earns for chosen companies, by a quota as well, and twice where two plans fit", async () => {
    const world = await setup();
    const { admin, company, north, south, service, deal, plan } = world;
    const outsider = await company("Outsider");
    const chosen: PartnerScope = { kind: "companies", companies: [north, outsider] };
    await world.start(plan());
    const quota = plan({
      name: "Quota",
      code: "Q",
      type: "quota",
      partners: chosen,
      quota: { period: "plan", measure: "amount", target: { kind: "fixed", amount: 1_000 } },
      // A fixed rate would earn nothing before the target is reached.
      sets: [
        {
          name: "",
          products: null,
          structure: {
            kind: "tier_flat",
            value: "percent",
            amount: null,
            tiers: [{ upTo: null, value: 10 }],
          },
        },
      ],
    });
    const id = await service.savePlan(admin, null, quota);
    // As for people, only plans of the same type are held against each other.
    expect(await service.activate(admin, id)).toEqual({ overlaps: [] });
    const twin = await service.savePlan(
      admin,
      null,
      plan({ name: "Twin", code: "T", partners: chosen }),
    );
    expect(await service.activate(admin, twin)).toEqual({ overlaps: ["Reseller commission"] });
    await service.removePlan(admin, twin);
    await deal(north, 600);
    await deal(outsider, 400);
    await deal(south, 1_000);
    await world.follow();
    const list = async () =>
      (await world.all())
        .map((row) => [row.recipient.name, row.plan.code, row.state, row.earned])
        .sort();
    expect(await list()).toEqual([
      ["North", "Q", "collecting", 60],
      ["North", "R-1", "pending", 60],
      ["Outsider", "Q", "collecting", 40],
      ["South", "R-1", "pending", 100],
    ]);
    await deal(north, 500);
    // A company that leaves the plan keeps what it has.
    await world.change(id, { partners: { kind: "companies", companies: [north] } });
    await deal(outsider, 9_000);
    await world.follow();
    expect((await list()).filter(([, code]) => code === "Q")).toEqual([
      ["North", "Q", "pending", 110],
      ["Outsider", "Q", "collecting", 40],
    ]);
    await expect(
      world.change(id, { partners: { kind: "program", programId: world.resellers, tiers: [] } }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("counts a deal of a registration as long as it names the partner, and one behind a document", async () => {
    const world = await setup();
    const { admin, records, north, service, deal, plan } = world;
    const contact = await records.create("Partner_Contacts", {
      Partner_Company: link(north),
      Last_Name: "Person",
      Email: "person@example.test",
    });
    const registration = await records.create("Deal_Registrations", {
      Registration_Name: "Registered",
      Partner_Company: link(north),
      Partner_Contact: { module: "Partner_Contacts", id: contact.id },
      Customer_Type: "New Customer",
      Customer_Company: "Customer",
      Email: "customer@example.test",
      Amount: 4_000,
      Closing_Date: dayAt(Date.now()),
    });
    const registrations = createPartnerRegistrations({
      reader: () => records,
      writer: () => records,
      mailer: {
        resolveSender: async () => ({ address: "sender@example.test" }),
        deliver: async () => {},
      },
      appUrl: "https://crm.example.test",
    });
    const seen = (await registrations.review(admin, registration.id))?.seen ?? "";
    const verdict = { approve: true, accountId: null, comment: "", seen } as const;
    await registrations.decide(admin, registration.id, verdict);
    const made = (await records.get("Deal_Registrations", registration.id)).fields
      .Registered_Deal as { id: string };
    await world.start(plan());
    await records.update("Deals", made.id, { Stage: "Closed Won" } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([400]);
    // Whoever takes the partner off the deal takes the commission back.
    await records.update("Deals", made.id, {
      Partner_Company: null,
      Partner_Contact: null,
    } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([0]);

    const { modules } = await service.choices(admin, "partners");
    expect(modules.map(({ module }) => module)).toEqual(
      expect.arrayContaining(["Deals", "Quotes", "Sales_Orders"]),
    );
    const product = await records.create("Products", { Product_Name: "Seat" } as never);
    await world.start(
      plan({
        name: "Lines",
        code: "L",
        basis: "items",
        event: {
          ...plan().event,
          module: "Quotes",
          criteria: { field: "Subject", comparator: "equal", value: "Offer" } as never,
          dateField: null,
          recipientField: "Deal_Name.Partner_Company",
          amountField: null,
          itemsField: "Quoted_Items",
        },
      }),
    );
    const source = await deal(north, 1, { Stage: "Qualification" });
    const account = await records.create("Accounts", { Account_Name: "Buyer" });
    await records.create("Quotes", {
      Subject: "Offer",
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: { module: "Deals", id: source.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 2, List_Price: 50 },
      ],
    } as never);
    await world.follow();
    const line = (await world.all()).find((row) => row.plan.code === "L");
    expect(line).toMatchObject({ recipient: { id: north }, earned: 10 });
  });

  it("works in the home currency at the rate of the deal", async () => {
    const world = await setup();
    const { admin, records, north, service, deal, plan } = world;
    const { isoCode } = await records.getHomeCurrency();
    const other = isoCode === "EUR" ? "USD" : "EUR";
    const currencies = new CurrencyService(admin);
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode, symbol: "H", ...look });
    await currencies.add({
      ...{ isoCode: other, symbol: "F", ...look },
      ...{ exchangeRate: 40, isActive: true },
    });
    await world.start(plan());
    const { id } = await deal(north, 1_000, { Currency: other });
    expect(Number((await records.get("Deals", id)).fields.Exchange_Rate)).toBe(40);
    await world.follow();
    const [row] = await world.all();
    expect(row).toMatchObject({ base: 40_000, earned: 4_000 });
    expect((await service.home(admin, "partners")).currency).toBe(isoCode);
  });
});

describe("a sale of a partner is paid once", () => {
  const DAYS = (n: number) => n * DAY;
  const tierFlat = (value: number) => [
    {
      name: "",
      products: null,
      structure: {
        kind: "tier_flat" as const,
        value: "percent" as const,
        amount: null,
        tiers: [{ upTo: null, value }],
      },
    },
  ];

  it("keeps what a merged company earned when the other has a tier of its own", async () => {
    const world = await setup();
    const { admin, records, resellers, north, south, service, deal, plan } = world;
    const scope = (tier: string): PartnerScope => ({
      kind: "program",
      programId: resellers,
      tiers: [tier],
    });
    const target = { kind: "fixed", amount: 100 } as const;
    const quota = (code: string, tier: string, percent: number) =>
      plan({
        ...{ name: code, code, type: "quota", partners: scope(tier), sets: tierFlat(percent) },
        quota: { period: "plan", measure: "amount", target },
      });
    await world.start(plan({ partners: scope(GOLD) }, 10));
    await world.start(plan({ name: "B", code: "B", partners: scope(BRONZE) }, 5));
    await world.start(quota("QG", GOLD, 2));
    await world.start(quota("QB", BRONZE, 1));
    const sold = await deal(south, 1_000, { Closing_Date: ago(5) });
    await world.follow();
    await world.approveAll();
    const amounts = async () =>
      (await service.payments(admin, undefined, "partners")).map((p) => p.amount).sort();
    expect(await amounts()).toEqual([10, 50]);
    await records.merge("Partner_Companies", {
      masterId: north,
      duplicateIds: [south],
      values: {},
    });
    await world.follow();
    await world.follow();
    await world.approveAll();
    expect(await amounts()).toEqual([10, 50]);
    // It is still balanced by the plan it was sold under, and new sales have the tier of today.
    await records.update("Deals", sold.id, { Amount: 2_000 } as never);
    await deal(north, 3_000);
    await world.follow();
    const list = (await world.all()).map((row) => [row.plan.code, row.earned]);
    expect(list.sort()).toEqual([
      ["B", 100],
      ["QB", 20],
      ["QG", 60],
      ["R-1", 300],
    ]);
  });

  it("does not pay again when a deal comes back to a partner after the other was settled", async () => {
    const world = await setup();
    const { records, north, south, deal, plan, clock } = world;
    await world.start(plan({ adjustment: { ...plan().adjustment, days: 10, from: "approval" } }));
    const { id } = await deal(north, 1_000);
    await world.follow();
    await records.update("Deals", id, { Partner_Company: link(south) } as never);
    await world.follow();
    await world.approveAll();
    clock.now = new Date(clock.now.getTime() + DAYS(12));
    await records.update("Deals", id, { Partner_Company: link(north) } as never);
    await world.follow();
    expect(await world.earned("South")).toEqual([100]);
    expect(await world.earned("North")).toEqual([0]);
  });

  it("does not count a sale of a settled quota for another partner", async () => {
    const world = await setup();
    const { records, north, south, deal, plan, clock } = world;
    await world.start(
      plan({
        type: "quota",
        sets: tierFlat(10),
        quota: { period: "plan", measure: "amount", target: { kind: "fixed", amount: 500 } },
        adjustment: { ...plan().adjustment, days: 10, from: "approval" },
      }),
    );
    const { id } = await deal(north, 1_000);
    await world.follow();
    await world.approveAll();
    clock.now = new Date(clock.now.getTime() + DAYS(12));
    await records.update("Deals", id, { Partner_Company: link(south) } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([100]);
    expect(await world.earned("South")).toEqual([]);
  });

  it("works out the quota of two merged companies the same way every time", async () => {
    const world = await setup();
    const { admin, records, company, north, south, service, deal, plan } = world;
    const third = await company("Third");
    await world.start(
      plan({
        type: "quota",
        sets: tierFlat(10),
        quota: { period: "plan", measure: "amount", target: { kind: "fixed", amount: 500 } },
      }),
    );
    await deal(north, 1_000);
    await deal(south, 2_000);
    await world.follow();
    await records.merge("Partner_Companies", {
      masterId: third,
      duplicateIds: [north, south],
      values: {},
    });
    const entries = async () => {
      const views = await Promise.all(
        (await world.all()).map(({ id }) => service.commission(admin, id)),
      );
      return views.flatMap((view) => view.entries.map(({ amount }) => amount)).sort();
    };
    await world.follow();
    const first = await entries();
    for (const Amount of [2_001, 2_000]) {
      const last = await deal(third, Amount, { Stage: "Qualification" });
      expect(last.id).toBeTruthy();
      await world.follow();
      expect(await entries()).toEqual(first);
    }
    expect((await world.earned("Third")).sort((a, b) => a - b)).toEqual([0, 300]);
  });

  it("ends a merge with the return of the merged company", async () => {
    const world = await setup();
    const { admin, records, north, south, service, deal, plan } = world;
    await world.start(plan());
    const contact = await records.create("Partner_Contacts", {
      Partner_Company: link(north),
      Last_Name: "Person",
      Email: "north@example.test",
    });
    await records.merge("Partner_Companies", {
      masterId: north,
      duplicateIds: [south],
      values: {},
    });
    const [deletion] = (await records.recycleBin.list()).entries.filter(
      ({ module }) => module === "Partner_Companies",
    );
    await records.recycleBin.restore([deletion?.id ?? ""]);
    await deal(south, 1_000);
    await world.follow();
    expect(await world.earned("South")).toEqual([100]);
    await records.delete("Partner_Companies", [south]);
    await world.follow();
    expect((await service.ofPartner(admin.orgId, contact.id)).count).toBe(0);
    expect((await world.all()).map(({ recipient }) => recipient.name)).toEqual(["South"]);
  });

  it("does not guess a tier that the history cannot tell", async () => {
    const world = await setup();
    const { admin, resellers, north, deal, plan } = world;
    await world.start(plan({ partners: { kind: "program", programId: resellers, tiers: [GOLD] } }));
    // A change from before tiers were kept by their id, to a tier that has another name today.
    await withOrg(admin, (tx) =>
      tx.execute(sql`INSERT INTO partner_membership_events
          (organization_id, program_id, company_id, kind, from_tier, to_tier, actor_id, at)
        VALUES (${admin.orgId}, ${resellers}, ${north}, 'lowered', 'Gold', 'Old name', ${admin.userId},
          ${new Date(Date.now() - 20 * DAY).toISOString()})`),
    );
    await deal(north, 1_000, { Closing_Date: ago(5) });
    await deal(north, 500, { Closing_Date: ago(30) });
    await world.follow();
    expect(await world.earned("North")).toEqual([50]);
  });

  it("keeps the commission of a document whose deal was removed for good", async () => {
    const world = await setup();
    const { records, north, deal, plan } = world;
    await world.start(
      plan({
        event: {
          ...plan().event,
          module: "Quotes",
          criteria: { field: "Subject", comparator: "equal", value: "Offer" } as never,
          dateField: null,
          recipientField: "Deal_Name.Partner_Company",
          amountField: "Grand_Total",
        },
      }),
    );
    const source = await deal(north, 1, { Stage: "Qualification" });
    const account = await records.create("Accounts", { Account_Name: "Buyer" });
    const product = await records.create("Products", { Product_Name: "Seat" } as never);
    await records.create("Quotes", {
      Subject: "Offer",
      Account_Name: { module: "Accounts", id: account.id },
      Deal_Name: { module: "Deals", id: source.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 2, List_Price: 50 },
      ],
    } as never);
    await world.follow();
    expect(await world.earned("North")).toEqual([10]);
    await records.delete("Deals", [source.id]);
    await world.follow();
    expect(await world.earned("North")).toEqual([10]);
    const [entry] = (await records.recycleBin.list()).entries.filter(
      ({ module }) => module === "Deals",
    );
    await records.recycleBin.purge([entry?.id ?? ""]);
    await deal(north, 2, { Stage: "Qualification" });
    await world.follow();
    expect(await world.earned("North")).toEqual([10]);
  });
  it("books once when several processes run, decide and pay at the same time", async () => {
    const world = await setup();
    const { admin, boss, records, north, service, clock, deal, plan } = world;
    const other = new Incentives({ now: () => clock.now });
    await world.start(plan());
    const { id } = await deal(north, 1_000);
    await Promise.all([world.follow(), other.follow(admin.orgId), world.follow()]);
    expect(await world.earned("North")).toEqual([100]);
    const [waiting] = (await service.approvals(boss, "partners")).rows;
    const decision = { round: waiting?.round ?? 0, decision: "approve" } as const;
    const decided = await Promise.allSettled([
      service.decide(boss, waiting?.id ?? "", decision),
      other.decide(boss, waiting?.id ?? "", decision),
      other.follow(admin.orgId),
    ]);
    expect(decided.filter(({ status }) => status === "rejected")).toHaveLength(1);
    const [payment] = await service.payments(admin, undefined, "partners");
    const pay = () => service.setPaid(admin, [payment?.id ?? ""], { paid: true });
    const paid = await Promise.allSettled([pay(), pay()]);
    expect(paid.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    // Deleted and restored again: taken back while nobody decided, so nothing is left to decide.
    await records.delete("Deals", [id]);
    await world.follow();
    expect(await world.all()).toMatchObject([{ earned: 0, pending: -100, approved: 100 }]);
    const [entry] = (await records.recycleBin.list()).entries;
    await records.recycleBin.restore([entry?.id ?? ""]);
    await Promise.all([world.follow(), other.follow(admin.orgId)]);
    expect(await world.all()).toMatchObject([
      { earned: 100, pending: 0, approved: 100, paid: 100, state: "approved" },
    ]);
    expect(await service.payments(admin, undefined, "partners")).toHaveLength(1);
  });

  it("decides what is open after the plan has ended and takes nothing new", async () => {
    const world = await setup();
    const { records, north, service, admin, deal, plan } = world;
    const id = await world.start(plan({ to: ago(-30) }));
    const { id: sold } = await deal(north, 1_000, { Closing_Date: ago(3) });
    await world.follow();
    await service.endPlan(admin, id);
    await deal(north, 5_000, { Closing_Date: ago(-1) });
    await world.follow();
    await world.approveAll();
    expect(await world.all()).toMatchObject([{ earned: 100, approved: 100, pending: 0 }]);
    await records.update("Deals", sold, { Amount: 0 } as never);
    await world.follow();
    await world.approveAll();
    expect((await service.payments(admin, undefined, "partners")).map((p) => p.amount)).toEqual([
      -100, 100,
    ]);
  });
});

describe("rights over commissions of partners", () => {
  it("separate them from incentives of people", async () => {
    const world = await setup();
    const { admin, boss, seller, north, service, deal, plan } = world;
    await world.start(plan());
    const people = await world.start(
      plan({
        name: "Sellers",
        code: "S",
        partners: undefined,
        recipients: [{ kind: "user", id: seller.userId }],
        event: { ...plan().event, recipientField: "Owner" },
      }),
    );
    await deal(north, 1_000);
    await world.follow();
    const list = async (who: "team" | "partners") =>
      (await service.commissions(admin, { who, all: true })).rows.map((row) => row.plan.code);
    expect([await list("team"), await list("partners")]).toEqual([["S"], ["R-1"]]);
    expect((await service.plans(admin)).map(({ code }) => code)).toEqual(["S"]);
    expect(await service.plans(admin, "partners")).toMatchObject([
      { code: "R-1", program: "Resellers", broken: false },
    ]);
    // A plan never changes whom it is for.
    await expect(
      world.change(people, { partners: { kind: "companies", companies: [north] } }),
    ).rejects.toMatchObject({ code: "validation" });

    const [ours] = await world.all();
    expect(await service.opens(seller, "partners")).toBe(false);
    await expect(service.commission(seller, ours?.id ?? "")).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await service.commissions(seller, { who: "partners", all: true })).count).toBe(0);
    await expect(service.choices(seller, "partners")).rejects.toMatchObject({
      code: "permission_denied",
    });
    // An approver decides what waits for them, and has no list of the others.
    expect(await service.home(boss, "partners")).toMatchObject({ manages: false, approvals: 1 });
    expect((await service.approvals(boss)).rows.map((row) => row.plan.code)).toEqual(["S"]);
    expect((await service.commissions(boss, { who: "partners", all: true })).count).toBe(0);
    await world.approveAll();

    const managing = async (right: "managePartners" | "manageIncentives") => {
      const standard = (await listProfiles(admin)).find(({ kind }) => kind === "standard");
      const profile = await cloneProfile(admin, {
        sourceProfileId: standard?.id ?? "",
        name: right,
      });
      await updateProfile(admin, {
        profileId: profile.id,
        permissions: {
          ...profile.permissions,
          admin: { ...profile.permissions.admin, [right]: true },
        },
      });
      return (await addAccessTestMember(admin, { profile: profile.id })).ctx;
    };
    const partners = await managing("managePartners");
    const incentives = await managing("manageIncentives");
    expect((await service.plans(partners, "partners")).length).toBe(1);
    await expect(service.plans(partners)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.plan(partners, people)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.savePlan(incentives, null, plan({ code: "X" }))).rejects.toMatchObject({
      code: "permission_denied",
    });
    expect((await service.commissions(incentives, { who: "partners", all: true })).count).toBe(0);
    const [payment] = await service.payments(admin, undefined, "partners");
    await expect(
      service.setPaid(incentives, [payment?.id ?? ""], { paid: true }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await service.setPaid(partners, [payment?.id ?? ""], { paid: true });
  });

  it("refuses partners that are not there", async () => {
    const { admin, records, north, service, plan } = await setup();
    const save = (partners: PartnerScope, code: string) =>
      service.savePlan(admin, null, plan({ partners, code }));
    await expect(save({ kind: "companies", companies: [north, "404"] }, "A")).rejects.toMatchObject(
      { fieldErrors: { recipients: ["company_gone"] } },
    );
    await expect(
      save({ kind: "program", programId: tierId(9), tiers: [] }, "B"),
    ).rejects.toMatchObject({ fieldErrors: { recipients: ["program"] } });
    const draft = await save({ kind: "companies", companies: [north] }, "C");
    await records.delete("Partner_Companies", [north]);
    await expect(service.activate(admin, draft)).rejects.toMatchObject({
      fieldErrors: { recipients: ["company_gone"] },
    });
  });

  it("shows a partner its own amounts and nothing of the plan", async () => {
    const world = await setup();
    const { admin, records, north, south, service, deal, plan } = world;
    const person = async (company: string) =>
      (
        await records.create("Partner_Contacts", {
          Partner_Company: link(company),
          Last_Name: "Person",
          Email: `${company}@example.test`,
        })
      ).id;
    const [mine, theirs] = [await person(north), await person(south)];
    await world.start(plan({ name: "Secret plan" }));
    await world.start(
      plan({
        name: "Secret target",
        code: "Q",
        type: "quota",
        partners: { kind: "companies", companies: [north] },
        quota: { period: "plan", measure: "amount", target: { kind: "fixed", amount: 99_999 } },
      }),
    );
    const own = await deal(north, 1_000);
    await deal(south, 7_000);
    await world.follow();
    await world.approveAll();
    const [paid] = (await service.payments(admin, undefined, "partners")).filter(
      ({ recipient }) => recipient.id === north,
    );
    await service.setPaid(admin, [paid?.id ?? ""], { paid: true, note: "Secret note" });
    const seen = await service.ofPartner(admin.orgId, mine);
    expect(seen).toMatchObject({ count: 1, approved: 100, paid: 100, open: 0, pending: 0 });
    expect(seen.rows).toMatchObject([
      {
        amount: 100,
        state: "approved",
        sources: [{ module: "Deals", id: own.id }],
        payouts: [{ amount: 100, state: "paid" }],
      },
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/Secret|1000|7000|700\b|South|R-1/);
    expect((await service.ofPartner(admin.orgId, theirs)).rows.map((row) => row.amount)).toEqual([
      700,
    ]);
    await records.delete("Partner_Companies", [south]);
    await expect(service.ofPartner(admin.orgId, theirs)).rejects.toMatchObject({
      code: "not_found",
    });
    const kinds = await withOrg(admin, (tx) =>
      tx.execute(sql`SELECT DISTINCT recipient_kind FROM incentive_commissions
        WHERE organization_id = ${admin.orgId}`),
    );
    expect(kinds.rows).toEqual([{ recipient_kind: "partner" }]);
  });
});
