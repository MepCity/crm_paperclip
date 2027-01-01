import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { type SQL, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import type { ProgramInput, Requirement } from "./model";
import { createPartnerPrograms, partnerMergeObserver } from "./programs";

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

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BRONZE, SILVER, GOLD] = [uuid(1), uuid(2), uuid(3)] as const;
const sum = (n: number, min: number, extra: Partial<Requirement> = {}): Requirement => ({
  id: uuid(n),
  name: "Won amount",
  description: "",
  module: "Deals",
  criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as never,
  count: "sum",
  field: "Amount",
  dateField: "Closing_Date",
  min,
  max: null,
  ...extra,
});
const resellers = (extra: Partial<ProgramInput> = {}): ProgramInput => ({
  name: "Resellers",
  description: "",
  kind: "tiered",
  cycle: "month",
  startMonth: 1,
  stayCycles: 1,
  tiers: [
    { id: BRONZE, name: "Bronze", match: "all", requirements: [] },
    { id: SILVER, name: "Silver", match: "all", requirements: [sum(11, 100)] },
    { id: GOLD, name: "Gold", match: "all", requirements: [sum(12, 1000)] },
  ],
  benefits: [
    { id: uuid(20), name: "Discount", description: "", kind: "number", values: { [GOLD]: "20" } },
  ],
  ...extra,
});

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  await installTestApps(admin, "prm");
  const records = createFixtureRecordService(admin, {
    system: true,
    writeObserver: partnerMergeObserver(admin),
    listMemberIds: async () => [admin.userId],
  });
  const company = async (name: string) =>
    (
      await records.create("Partner_Companies", {
        Partner_Company_Name: name,
        Partner_Status: "Qualified",
        Email: "partner@example.test",
      })
    ).id;
  const account = await records.create("Accounts", { Account_Name: "Firm" } as never);
  const deal = (partner: string, Amount: number, Closing_Date: string, Stage = "Closed Won") =>
    records.create("Deals", {
      Deal_Name: "Deal",
      Account_Name: { module: "Accounts", id: account.id },
      Partner_Company: { module: "Partner_Companies", id: partner },
      Stage,
      Closing_Date,
      Amount,
    } as never);
  const clock = { now: new Date("2026-05-20T09:00:00Z") };
  const programs = createPartnerPrograms({ now: () => clock.now });
  return { admin, records, company, deal, clock, programs };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const standing = async ({ programs, admin }: Setup, id: string, companyId: string) => {
  const found = (await programs.view(admin, id)).partners.find(
    (one) => one.companyId === companyId,
  );
  if (!found) throw new Error("Not in the program");
  return found;
};

describe("partner programs", () => {
  it("measures each partner by its own records and leaves the decision to a person", async () => {
    const all = await setup();
    const { admin, programs, company, deal, clock } = all;
    const [north, south] = [await company("North"), await company("South")];
    await deal(north, 1200, "2026-04-30");
    await deal(north, 5000, "2026-04-10", "Qualification");
    await deal(north, 40, "2026-05-02");
    await deal(south, 60, "2026-04-15");
    const id = await programs.save(admin, null, resellers());
    await programs.addPartners(admin, id, BRONZE, [north, south]);

    const first = await standing(all, id, north);
    expect(first.current).toMatchObject({ from: "2026-05-01", to: "2026-05-31" });
    expect(first.current.tiers[2]?.requirements).toEqual([
      { requirementId: uuid(12), value: 40, met: false },
    ]);
    expect(first.past[0]?.tiers.map((tier) => tier.met)).toEqual([true, true, true]);
    expect(first.advice).toEqual({ kind: "raise", tierId: GOLD });
    expect((await standing(all, id, south)).advice).toEqual({ kind: "keep" });

    await programs.decide(admin, id, north, { from: BRONZE, to: GOLD, note: "A strong April" });
    await expect(
      programs.decide(admin, id, north, { from: BRONZE, to: SILVER, note: "" }),
    ).rejects.toMatchObject({ code: "conflict" });
    // May is over; the partner came to Gold in the middle of it, so it is not held against it.
    clock.now = new Date("2026-06-02T09:00:00Z");
    expect((await standing(all, id, north)).advice).toEqual({ kind: "keep" });
    clock.now = new Date("2026-07-02T09:00:00Z");
    expect((await standing(all, id, north)).advice).toEqual({ kind: "lower", tierId: BRONZE });
    await programs.decide(admin, id, north, { from: GOLD, to: GOLD, note: "" });
    await programs.decide(admin, id, north, { from: GOLD, to: SILVER, note: "" });
    const { events } = await programs.view(admin, id);
    expect(
      events
        .filter((event) => event.companyId === north)
        .map(({ kind, from, to, note }) => [kind, from, to, note]),
    ).toEqual([
      ["lowered", "Gold", "Silver", ""],
      ["kept", "Gold", "Gold", ""],
      ["raised", "Bronze", "Gold", "A strong April"],
      ["added", "", "Bronze", ""],
    ]);
  });

  it("keeps a company in one program and a tier with partners in place", async () => {
    const all = await setup();
    const { admin, programs, company } = all;
    const north = await company("North");
    const id = await programs.save(admin, null, resellers());
    const other = await programs.save(admin, null, resellers({ name: "Agents" }));
    await programs.addPartners(admin, id, SILVER, [north]);
    await expect(programs.addPartners(admin, other, BRONZE, [north])).rejects.toMatchObject({
      code: "conflict",
    });
    const input = resellers();
    await expect(
      programs.save(admin, id, { ...input, tiers: input.tiers.filter((t) => t.id !== SILVER) }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      programs.save(admin, null, resellers({ name: "RESELLERS" })),
    ).rejects.toMatchObject({ fieldErrors: { name: ["taken"] } });
    await programs.setPartnerStatus(admin, id, north, "inactive");
    expect(await programs.list(admin)).toEqual([
      expect.objectContaining({ name: "Agents", partners: 0 }),
      expect.objectContaining({ name: "Resellers", partners: 1, active: 0 }),
    ]);
    await programs.removePartner(admin, id, north);
    await programs.addPartners(admin, other, BRONZE, [north]);
  });

  it("gives a company the place of the one merged into it, unless it has its own", async () => {
    const all = await setup();
    const { admin, records, programs, company } = all;
    const names = ["Old", "Kept", "Idle", "Second", "Own", "Other"];
    const [old, kept, idle, second, own, other] = (await Promise.all(names.map(company))) as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const id = await programs.save(admin, null, resellers());
    await programs.addPartners(admin, id, BRONZE, [idle, own]);
    await programs.addPartners(admin, id, SILVER, [old, second, other]);
    await programs.setPartnerStatus(admin, id, idle, "inactive");
    const before = await standing(all, id, second);

    // The active place counts, not the inactive one of the other duplicate.
    await records.merge("Partner_Companies", {
      masterId: kept,
      duplicateIds: [idle, second],
      values: {},
    });
    await expect
      .poll(async () => (await programs.view(admin, id)).partners.map((one) => one.companyId))
      .toContain(kept);
    expect(await standing(all, id, kept)).toMatchObject({
      tierId: SILVER,
      status: "active",
      tierSince: before.tierSince,
    });
    const told = async (companyId: string) =>
      (await programs.view(admin, id)).events
        .filter((event) => event.companyId === companyId)
        .map(({ kind, from, to }) => [kind, from, to]);
    expect(await told(kept)).toEqual([["added", "", "Silver"]]);
    expect((await told(second))[0]).toEqual(["removed", "Silver", ""]);

    // A company with a place of its own keeps it, and so does the one in the recycle bin.
    await records.merge("Partner_Companies", { masterId: own, duplicateIds: [other], values: {} });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await standing(all, id, own)).tierId).toBe(BRONZE);
    const [deletion] = (await records.recycleBin.list()).entries.filter(
      (one) => one.recordId === other,
    );
    await records.recycleBin.restore([deletion?.id ?? ""]);
    expect((await standing(all, id, other)).tierId).toBe(SILVER);

    // Told again after a crash, nothing moves a second time.
    await partnerMergeObserver(admin).afterWrite({
      module: "Partner_Companies",
      kind: "edit",
      record: await records.get("Partner_Companies", kept),
      previous: undefined,
      label: "Kept",
      merged: [idle, second],
    });
    expect(await told(kept)).toHaveLength(1);
    expect((await standing(all, id, old)).status).toBe("active");
  });

  it("asks for records of a partner, a day and a number", async () => {
    const { admin, programs } = await setup();
    const names = (await programs.requirementModules(admin)).map(({ module }) => module);
    expect(names).toEqual(["Accounts", "Deal_Registrations", "Deals", "Leads", "Partner_Contacts"]);
    const saving = (extra: Partial<Requirement>) =>
      programs.save(
        admin,
        null,
        resellers({
          tiers: [{ id: GOLD, name: "Gold", match: "all", requirements: [sum(12, 1, extra)] }],
        }),
      );
    const path = "tiers.0.requirements.0";
    for (const [extra, field] of [
      [{ module: "Cases" }, "module"],
      [{ dateField: "Amount" }, "dateField"],
      [{ field: "Deal_Name" }, "field"],
      [{ criteria: { field: "No_Such", comparator: "equal", value: "x" } as never }, "criteria"],
    ] as const)
      await expect(saving(extra), field).rejects.toMatchObject({
        fieldErrors: { [`${path}.${field}`]: expect.any(Array) },
      });
  });

  it("is for people with the permission, inside their own organization", async () => {
    const all = await setup();
    const { admin, programs, company } = all;
    const north = await company("North");
    const id = await programs.save(admin, null, resellers());
    const member = (await addAccessTestMember(admin)).ctx;
    const stranger = (await setup()).admin;
    const calls = (ctx: OrgContext) => [
      () => programs.view(ctx, id),
      () => programs.save(ctx, id, resellers()),
      () => programs.addPartners(ctx, id, BRONZE, [north]),
      () => programs.setStatus(ctx, id, "inactive"),
      () => programs.decide(ctx, id, north, { from: BRONZE, to: GOLD, note: "" }),
      () => programs.remove(ctx, id),
    ];
    for (const call of calls(member))
      await expect(call()).rejects.toMatchObject({ code: "permission_denied" });
    await expect(programs.list(member)).rejects.toMatchObject({ code: "permission_denied" });
    for (const call of calls(stranger)) await expect(call()).rejects.toThrow();
    expect(await programs.list(stranger)).toEqual([]);
    expect(await programs.list(admin)).toHaveLength(1);
    // Below the services the database itself keeps the organizations apart.
    await programs.addPartners(admin, id, BRONZE, [north]);
    const asApp = (ctx: OrgContext, query: SQL) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.org_id', ${ctx.orgId}, true)`);
        return (await tx.execute(query)).rows;
      });
    for (const table of ["partner_programs", "partner_memberships", "partner_membership_events"]) {
      const rows = (ctx: OrgContext) => asApp(ctx, sql`SELECT 1 FROM ${sql.identifier(table)}`);
      expect([(await rows(admin)).length, (await rows(stranger)).length], table).toEqual([1, 0]);
    }
    const settings = sql`INSERT INTO partner_settings (organization_id, registration, updated_by)
      VALUES (${admin.orgId}, '{}'::jsonb, 'x')`;
    await expect(asApp(stranger, settings)).rejects.toThrow();
    await asApp(admin, settings);
    expect(await asApp(stranger, sql`SELECT 1 FROM partner_settings`)).toEqual([]);
  });
});
