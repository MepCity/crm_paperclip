import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cloneProfile,
  createRole,
  listProfiles,
  listRoles,
  putFieldPermissions,
  setMemberAccess,
} from "../access";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "../format";
import type { EnqueueJob } from "../jobs";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import { serializeCsv } from "../transfer/csv";
import { createTransferService } from "../transfer/service";
import type { PlanInput, Structure } from "./model";
import { type CommissionLine, Incentives } from "./service";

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
const WON = { field: "Stage", comparator: "equal", value: "Closed Won" } as never;
/** 5 % to 10,000, 7 % to 50,000 and 10 % above, of the whole amount. */
const TIERS: Structure = {
  kind: "tier_flat",
  value: "percent",
  amount: null,
  tiers: [
    { upTo: 10_000, value: 5 },
    { upTo: 50_000, value: 7 },
    { upTo: null, value: 10 },
  ],
};

/** An administrator, a manager and two people below the manager. */
async function setup() {
  const { ctx: admin } = await createTestOrganization();
  await installTestApps(admin, "incentives");
  const manager = (await listRoles(admin)).find((role) => role.name === "Manager");
  if (!manager) throw new Error("No manager role");
  const rep = await createRole(admin, { name: "Rep", parentRoleId: manager.id });
  const boss = (await addAccessTestMember(admin, { role: "Manager" })).ctx;
  const one = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const two = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const everybody = [admin, boss, one, two].map((ctx) => ctx.userId);
  const clock = { now: new Date() };
  const jobs: EnqueueJob[] = [];
  const jobQueue = { enqueue: async (_ref: unknown, job: EnqueueJob) => void jobs.push(job) };
  const service = new Incentives({ now: () => clock.now, jobQueue: jobQueue as never });
  const records = createFixtureRecordService(admin, {
    system: true,
    listMemberIds: async () => everybody,
    writeObserver: service.observer(admin),
  });
  const account = await records.create("Accounts", { Account_Name: "Firm" } as never);
  const deal = (owner: OrgContext, Amount: number, extra: Record<string, unknown> = {}) =>
    records.create("Deals", {
      Deal_Name: `Deal ${Amount}`,
      Account_Name: { module: "Accounts", id: account.id },
      Owner: owner.userId,
      Stage: "Closed Won",
      Closing_Date: dayAt(Date.now()),
      Amount,
      ...extra,
    } as never);
  const plan = (changes: Partial<PlanInput> = {}): PlanInput => ({
    name: "Deals",
    code: "D-1",
    description: "",
    type: "transaction",
    basis: "total",
    event: {
      module: "Deals",
      when: "both",
      criteria: WON,
      dateField: null,
      recipientField: "Owner",
      amountField: "Amount",
      itemsField: null,
      itemAmount: "Net_Total",
    },
    adjustment: { days: 30, from: "event", clawback: { kind: "unmet" }, clawbackApproval: true },
    quota: null,
    sets: [{ name: "", products: null, structure: TIERS }],
    recipients: [{ kind: "role", id: rep.id }],
    approval: {
      steps: [{ kind: "user", id: boss.userId, mode: "any" }],
      method: "all",
      order: "sequential",
      allowSelf: false,
    },
    from: dayAt(Date.now() - DAY),
    to: dayAt(Date.now() + 300 * DAY),
    ...changes,
  });
  const start = async (input: PlanInput) => {
    const id = await service.savePlan(admin, null, input);
    expect(await service.activate(admin, id, { overlap: true })).toEqual({ overlaps: [] });
    return id;
  };
  const follow = () => service.follow(admin.orgId);
  const all = async (ctx = admin): Promise<CommissionLine[]> =>
    (await service.commissions(ctx, { who: "team", all: true })).rows;
  const of = async (person: OrgContext) =>
    (await all()).filter(({ recipient }) => recipient.id === person.userId);
  const rows = async (table: string) =>
    withOrg(admin, async (tx) => {
      const { rows: found } = await tx.execute(
        sql`SELECT * FROM ${sql.identifier(table)} WHERE organization_id = ${admin.orgId} ORDER BY id`,
      );
      return found as Record<string, unknown>[];
    });
  return {
    admin,
    boss,
    one,
    two,
    rep,
    records,
    deal,
    clock,
    jobs,
    service,
    plan,
    start,
    follow,
    all,
    of,
    rows,
  };
}
type World = Awaited<ReturnType<typeof setup>>;
const approveAll = async ({ service, boss }: World) => {
  for (const { id, round } of (await service.approvals(boss)).rows)
    await service.decide(boss, id, { round, decision: "approve" });
};
const only = async ({ all }: World) => {
  const [row, more] = await all();
  if (!row || more) throw new Error("Not exactly one incentive");
  return row;
};

describe("following sales", () => {
  it("earns once, however often and by however many it is worked out", async () => {
    const world = await setup();
    const { one, two, deal, plan, start, follow, clock, of, rows } = world;
    const plans = [await start(plan()), await start(plan({ name: "Second", code: "D-2" }))];
    await deal(one, 8_000);
    await deal(two, 40_000);
    await deal(two, 999, { Stage: "Qualification" });
    await Promise.all([
      follow(),
      follow(),
      new Incentives({ now: () => clock.now }).follow(one.orgId),
    ]);
    // Another day, so that nothing is taken from what is known already.
    clock.now = new Date(clock.now.getTime() + DAY);
    await follow();
    expect((await of(one)).map(({ earned }) => earned)).toEqual([400, 400]);
    expect((await of(two)).map(({ earned }) => earned)).toEqual([2_800, 2_800]);
    expect(await rows("incentive_entries")).toHaveLength(4);
    expect(new Set((await rows("incentive_commissions")).map((row) => row.plan_id))).toEqual(
      new Set(plans),
    );
  });

  it("balances a changed sale with a difference and takes a lost one back", async () => {
    const world = await setup();
    const { admin, boss, one, records, deal, plan, start, follow, service } = world;
    await start(plan());
    const { id } = await deal(one, 8_000);
    await follow();
    await approveAll(world);
    let row = await only(world);
    expect([row.state, row.approved, row.pending]).toEqual(["approved", 400, 0]);

    // 12,000 reaches the second tier: 840 in all, 440 more.
    await records.update("Deals", id, { Amount: 12_000 } as never);
    await follow();
    row = await only(world);
    expect([row.state, row.earned, row.pending, row.round]).toEqual(["pending", 840, 440, 2]);
    await approveAll(world);
    await records.update("Deals", id, { Stage: "Closed Lost" } as never);
    await follow();
    row = await only(world);
    expect([row.state, row.earned, row.pending]).toEqual(["pending", 0, -840]);
    await approveAll(world);

    const view = await service.commission(admin, row.id);
    expect(view.entries.map(({ kind, amount, state }) => [kind, amount, state])).toEqual([
      ["earning", 400, "approved"],
      ["adjustment", 440, "approved"],
      ["clawback", -840, "approved"],
    ]);
    expect(view.payments.map(({ amount }) => amount).sort((a, b) => a - b)).toEqual([
      -840, 400, 440,
    ]);
    expect(await service.summary(boss, { who: "team" })).toMatchObject({
      earned: 0,
      pending: 0,
      approved: 0,
      open: 0,
    });
  });

  it("asks once for what changed before anybody decided", async () => {
    const world = await setup();
    const { one, records, deal, plan, start, follow, service, boss } = world;
    await start(plan());
    const { id } = await deal(one, 8_000);
    await follow();
    const seen = await only(world);
    await records.update("Deals", id, { Amount: 9_000 } as never);
    await follow();
    // The approver looked at 400, and it is 450 now.
    await expect(
      service.decide(boss, seen.id, { round: seen.round, decision: "approve" }),
    ).rejects.toMatchObject({ code: "conflict" });
    await approveAll(world);
    const row = await only(world);
    expect((await service.commission(boss, row.id)).payments.map((p) => p.amount)).toEqual([450]);

    const other = await deal(one, 100);
    await follow();
    await records.update("Deals", other.id, { Stage: "Closed Lost" } as never);
    await follow();
    const gone = (await world.all()).find(({ record }) => record?.id === other.id);
    // Nothing was approved, so nothing is to be taken back.
    expect([gone?.state, gone?.pending, gone?.approved]).toEqual(["offset", 0, 0]);
    expect((await service.approvals(boss)).count).toBe(0);
  });

  it("leaves a sale alone after its window and takes back only what the conditions name", async () => {
    const world = await setup();
    const { one, two, records, deal, plan, start, follow, clock, of } = world;
    await start(plan({ adjustment: { ...plan().adjustment, days: 5 } }));
    await start(
      plan({
        name: "Kept",
        code: "K",
        recipients: [{ kind: "user", id: two.userId }],
        adjustment: {
          ...plan().adjustment,
          clawback: {
            kind: "criteria",
            criteria: { field: "Stage", comparator: "equal", value: "Closed Lost" } as never,
          },
        },
      }),
    );
    const first = await deal(one, 1_000);
    const second = await deal(two, 1_000);
    await follow();
    clock.now = new Date(clock.now.getTime() + 6 * DAY);
    await records.update("Deals", first.id, { Amount: 9_000 } as never);
    await records.update("Deals", second.id, { Stage: "Negotiation/Review" } as never);
    await follow();
    expect((await of(one)).map(({ earned }) => earned)).toEqual([50]);
    const kept = async () =>
      (await of(two)).filter(({ plan: { code } }) => code === "K").map(({ earned }) => earned);
    expect(await kept()).toEqual([50]);
    await records.update("Deals", second.id, { Stage: "Closed Lost" } as never);
    await follow();
    expect(await kept()).toEqual([0]);
  });

  it("goes with the owner of the sale and stops for people who left the plan", async () => {
    const world = await setup();
    const { admin, one, two, boss, records, deal, plan, start, follow, of, service } = world;
    const id = await start(
      plan({ recipients: [one, two].map((ctx) => ({ kind: "user" as const, id: ctx.userId })) }),
    );
    const sale = await deal(one, 1_000);
    await deal(boss, 1_000);
    await follow();
    expect(await of(boss)).toEqual([]);
    await records.update("Deals", sale.id, { Owner: two.userId } as never);
    await follow();
    expect((await of(one)).map(({ earned, state }) => [earned, state])).toEqual([[0, "offset"]]);
    expect((await of(two)).map(({ earned }) => earned)).toEqual([50]);

    const {
      version,
      state: _state,
      history: _history,
      id: _id,
      ...stored
    } = await service.plan(admin, id);
    await service.savePlan(
      admin,
      id,
      { ...stored, recipients: [{ kind: "user", id: one.userId }] },
      version,
    );
    await records.update("Deals", sale.id, { Amount: 2_000 } as never);
    await deal(two, 5_000);
    await follow();
    expect((await of(two)).map(({ earned }) => earned)).toEqual([50]);
  });

  it("takes back what a deleted sale earned", async () => {
    const world = await setup();
    const { one, records, deal, plan, start, follow } = world;
    await start(plan());
    const { id } = await deal(one, 1_000);
    await follow();
    await approveAll(world);
    await records.delete("Deals", [id]);
    await follow();
    expect(await only(world)).toMatchObject({ earned: 0, pending: -50, state: "pending" });
  });

  it("counts a sale by its date field and works in the home currency", async () => {
    const world = await setup();
    const { one, deal, plan, start, follow, all, records } = world;
    await start(plan({ event: { ...plan().event, dateField: "Closing_Date" } }));
    await deal(one, 1_000, { Closing_Date: dayAt(Date.now() - 40 * DAY) });
    const dated = await deal(one, 2_000);
    await follow();
    expect((await all()).map(({ earned, eventDay }) => [earned, eventDay])).toEqual([
      [100, dayAt(Date.now())],
    ]);
    await records.update("Deals", dated.id, {
      Closing_Date: dayAt(Date.now() - 40 * DAY),
    } as never);
    await follow();
    expect((await all())[0]?.earned).toBe(0);
  });

  it("pays products by set, amounts by the piece", async () => {
    const world = await setup();
    const { one, records, plan, start, follow, service, admin } = world;
    const product = async (name: string, Unit_Price: number) =>
      (await records.create("Products", { Product_Name: name, Unit_Price } as never)).id;
    const [pen, desk] = [await product("Pen", 10), await product("Desk", 300)];
    const account = await records.create("Accounts", { Account_Name: "Buyer" } as never);
    await start(
      plan({
        basis: "items",
        event: {
          ...plan().event,
          module: "Invoices",
          criteria: { field: "Status", comparator: "equal", value: "Approved" } as never,
          amountField: null,
          itemsField: "Invoiced_Items",
        },
        sets: [
          {
            name: "Pens",
            products: [{ id: pen, name: "Pen" }],
            structure: { kind: "fixed", value: "amount", amount: 0.25, tiers: [] },
          },
          {
            name: "Rest",
            products: null,
            structure: { kind: "fixed", value: "percent", amount: 3, tiers: [] },
          },
        ],
      }),
    );
    await records.create("Invoices", {
      Subject: "Order",
      Status: "Approved",
      Owner: one.userId,
      Account_Name: { module: "Accounts", id: account.id },
      Invoiced_Items: [
        { Product_Name: { module: "Products", id: pen }, Quantity: 7, List_Price: 10 },
        { Product_Name: { module: "Products", id: desk }, Quantity: 2, List_Price: 300 },
      ],
    } as never);
    await follow();
    const row = await only(world);
    // 7 pens at 0.25 are 1.75, and 3 % of 600 are 18.
    expect(row).toMatchObject({ earned: 19.75, base: 670 });
    expect(
      (await service.commission(admin, row.id)).detail?.sets.map(({ set, amount }) => [
        set,
        amount,
      ]),
    ).toEqual([
      ["Pens", 1.75],
      ["Rest", 18],
    ]);
  });

  it("collects a quota and pays when the target is reached or the period is over", async () => {
    const world = await setup();
    const { one, two, records, deal, plan, start, follow, clock, of, service, boss } = world;
    await start(
      plan({
        type: "quota",
        quota: { period: "plan", measure: "amount", target: { kind: "fixed", amount: 10_000 } },
        to: dayAt(Date.now() + 10 * DAY),
        sets: [
          {
            name: "",
            products: null,
            structure: {
              kind: "tier_marginal",
              value: "percent",
              amount: null,
              tiers: [
                { upTo: 100, value: 2 },
                { upTo: null, value: 5 },
              ],
            },
          },
        ],
      }),
    );
    const sale = await deal(one, 6_000);
    await deal(two, 3_000);
    await follow();
    expect((await of(one))[0]).toMatchObject({ state: "collecting", earned: 120, pending: 0 });
    expect((await service.approvals(boss)).count).toBe(0);
    await deal(one, 6_000);
    await follow();
    // 10,000 at 2 % and 2,000 at 5 %.
    expect((await of(one))[0]).toMatchObject({ state: "pending", earned: 300, pending: 300 });
    await approveAll(world);
    await records.update("Deals", sale.id, { Stage: "Closed Lost" } as never);
    await follow();
    expect((await of(one))[0]).toMatchObject({ state: "pending", earned: 120, pending: -180 });
    clock.now = new Date(clock.now.getTime() + 12 * DAY);
    await follow();
    expect((await of(two))[0]).toMatchObject({ state: "pending", earned: 60, pending: 60 });
  });

  it("asks for one run however many records are written, and is quick with 5,000", async () => {
    const { service, one, plan, start, follow, jobs, all, admin } = await setup();
    await start(plan());
    const lines = (prefix: string) =>
      Array.from({ length: 5_000 }, (_, index) => [
        `${prefix} ${index}`,
        "Firm",
        "Closed Won",
        dayAt(Date.now()),
        String(100 + index),
      ]);
    const headers = ["Deal_Name", "Account_Name", "Stage", "Closing_Date", "Amount"];
    const time = async (prefix: string, writeObserver?: ReturnType<typeof service.observer>) => {
      const transfers = createTransferService({
        records: (ctx) =>
          createFixtureRecordService(ctx, {
            listMemberIds: async () => [one.userId],
            ...(writeObserver ? { writeObserver } : {}),
          }),
        authorize: async () => {},
        listActors: async () => [{ id: one.userId, name: "One" }],
      });
      const owner: OrgContext = { ...one, role: "admin" };
      const { uploadId } = await transfers.previewImport(owner, "Deals", {
        name: "deals.csv",
        bytes: new TextEncoder().encode(serializeCsv(headers, lines(prefix))),
        charset: "UTF-8",
      });
      const begin = performance.now();
      const { counts, rows } = await transfers.runImport(owner, "Deals", uploadId, {
        mode: "add",
        ignoreEmptyOnUpdate: false,
        mapping: headers.map((field, column) => ({ field, column })),
        defaults: [],
      });
      expect(counts, JSON.stringify(rows[0])).toMatchObject({ created: 5_000 });
      return performance.now() - begin;
    };
    const without = await time("Quiet");
    const asked = jobs.length;
    const heardFrom = Date.now();
    const observed = await time("Heard", service.observer(admin));
    console.info(`import without ${without.toFixed(0)} ms, observed ${observed.toFixed(0)} ms`);
    expect(jobs.length - asked).toBeLessThan(5 + observed / 3_000);
    // A run that the start of the plan asked for may still lie ahead and then serves the import too.
    expect(jobs.at(-1)?.runAt).toBeGreaterThan(heardFrom);
    const begin = performance.now();
    await follow();
    console.info(`10,000 incentives in ${(performance.now() - begin).toFixed(0)} ms`);
    expect((await all()).length).toBe(10_000);
  }, 240_000);

  it("does not hear of modules without a plan", async () => {
    const { records, jobs, plan, start } = await setup();
    await start(plan());
    jobs.length = 0;
    await records.create("Accounts", { Account_Name: "Quiet" } as never);
    expect(jobs).toEqual([]);
  });
});

describe("approval and payment", () => {
  it("keeps people from their own incentive and lets a refusal stand", async () => {
    const world = await setup();
    const { admin, one, two, boss, deal, plan, start, follow, service, records } = world;
    await start(
      plan({
        approval: {
          ...plan().approval,
          steps: [
            { kind: "user", id: one.userId, mode: "any" },
            { kind: "user", id: boss.userId, mode: "any" },
          ],
        },
      }),
    );
    const { id } = await deal(one, 1_000);
    await follow();
    const row = await only(world);
    // An administrator stands in for the first step, because it names the recipient.
    expect((await service.approvals(one)).count).toBe(0);
    await expect(
      service.decide(one, row.id, { round: 1, decision: "approve" }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await expect(
      service.decide(boss, row.id, { round: 1, decision: "approve" }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      service.decide(admin, row.id, { round: 1, decision: "delegate", delegateTo: one.userId }),
    ).rejects.toMatchObject({ code: "validation" });
    await service.decide(admin, row.id, {
      round: 1,
      decision: "delegate",
      delegateTo: two.userId,
      comment: "On holiday",
    });
    expect((await service.approvals(admin)).count).toBe(0);
    expect((await service.approvals(two)).rows.map((one) => one.id)).toEqual([row.id]);
    expect(await service.opens(two)).toBe(true);
    await service.decide(two, row.id, { round: 1, decision: "approve" });
    expect((await only(world)).state).toBe("pending");
    await service.decide(boss, row.id, { round: 1, decision: "reject", comment: "No contract" });
    expect(await only(world)).toMatchObject({ state: "rejected", approved: 0, pending: 0 });
    expect(await service.payments(admin)).toEqual([]);

    // A refused incentive is not asked for again by itself.
    await records.update("Deals", id, { Amount: 2_000 } as never);
    await follow();
    expect(await only(world)).toMatchObject({ state: "rejected", earned: 100, pending: 0 });
    await expect(service.resubmit(boss, row.id)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await service.resubmit(admin, row.id);
    expect(await only(world)).toMatchObject({ state: "pending", pending: 100, round: 2 });
    expect((await service.commission(admin, row.id)).history.map(({ kind }) => kind)).toEqual([
      "adjustment",
      "resubmitted",
      "reject",
      "approve",
      "delegate",
      "earning",
    ]);
  });

  it("notes payments, and nobody pays themselves", async () => {
    const world = await setup();
    const { admin, one, boss, deal, plan, start, follow, service } = world;
    await start(
      plan({ recipients: [admin, one].map(({ userId }) => ({ kind: "user", id: userId })) }),
    );
    await deal(one, 1_000);
    await deal(admin, 2_000);
    await follow();
    expect(await service.payments(admin)).toEqual([]);
    await approveAll(world);
    const payments = await service.payments(admin);
    const mine = payments.find(({ recipient }) => recipient.id === admin.userId);
    const theirs = payments.find(({ recipient }) => recipient.id === one.userId);
    if (!mine || !theirs) throw new Error("No payments");
    await expect(service.setPaid(boss, [theirs.id], { paid: true })).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(service.setPaid(admin, [mine.id], { paid: true })).rejects.toMatchObject({
      code: "validation",
    });
    await service.setPaid(admin, [theirs.id], { paid: true, note: "Salary of May" });
    await expect(service.setPaid(admin, [theirs.id], { paid: true })).rejects.toMatchObject({
      code: "conflict",
    });
    expect(
      (await service.payments(one)).map(({ state, note, amount }) => [state, note, amount]),
    ).toEqual([["paid", "Salary of May", 50]]);
    expect(await service.summary(one, { who: "me" })).toMatchObject({
      earned: 50,
      paid: 50,
      open: 0,
    });
  });

  it("cannot be rewritten in the database", async () => {
    const world = await setup();
    const { admin, one, deal, plan, start, follow } = world;
    await start(plan());
    await deal(one, 1_000);
    await follow();
    await approveAll(world);
    const attempt = (statement: ReturnType<typeof sql>) =>
      expect(
        withOrg(admin, async (tx) => {
          await tx.execute(sql`SET LOCAL ROLE crm_app`);
          return tx.execute(statement);
        }),
      ).rejects.toThrow();
    await attempt(sql`UPDATE incentive_history SET kind = 'x'`);
    await attempt(sql`DELETE FROM incentive_history`);
    await attempt(sql`UPDATE incentive_decisions SET comment = 'x'`);
    await attempt(sql`UPDATE incentive_entries SET amount = 1`);
    await attempt(sql`DELETE FROM incentive_entries`);
    await attempt(sql`UPDATE incentive_payments SET amount = 1`);
  });

  it("takes a clawback back at once where the plan says so", async () => {
    const world = await setup();
    const { one, records, deal, plan, start, follow } = world;
    await start(plan({ adjustment: { ...plan().adjustment, clawbackApproval: false } }));
    const { id } = await deal(one, 1_000);
    await follow();
    await approveAll(world);
    await records.update("Deals", id, { Stage: "Closed Lost" } as never);
    await follow();
    expect(await only(world)).toMatchObject({ state: "approved", pending: 0, approved: 0 });
  });
});

describe("plans and rights", () => {
  it("show each person their own, managers their team, and plans to who manages them", async () => {
    const world = await setup();
    const { admin, boss, one, two, rep, deal, plan, start, follow, service, all } = world;
    await start(plan());
    await deal(one, 1_000);
    const { id: hidden } = await deal(two, 2_000);
    await follow();
    expect((await all(one)).map(({ recipient }) => recipient.id)).toEqual([one.userId]);
    expect((await service.commissions(one, { who: "team", person: two.userId })).rows).toEqual([]);
    expect(await all(boss)).toHaveLength(2);
    expect(await service.summary(boss, { who: "team" })).toMatchObject({ pending: 150 });
    const theirs = (await all()).find(({ record }) => record?.id === hidden);
    await expect(service.commission(one, theirs?.id ?? "")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(service.plans(boss)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.savePlan(one, null, plan())).rejects.toMatchObject({
      code: "permission_denied",
    });
    expect(await service.home(one)).toMatchObject({ manages: false, team: false, approvals: 0 });
    expect(await service.home(boss)).toMatchObject({ manages: false, team: true, approvals: 2 });

    const profile = (await listProfiles(admin)).find(({ kind }) => kind === "standard");
    if (!profile) throw new Error("No profile");
    const narrow = await cloneProfile(admin, {
      sourceProfileId: profile.id,
      name: "No amounts",
    });
    await putFieldPermissions(admin, {
      profileId: narrow.id,
      module: "Deals",
      fields: [{ field: "Amount", access: "hidden" }],
    });
    await setMemberAccess(admin, { userId: one.userId, profileId: narrow.id, roleId: rep.id });
    const [own] = await all(one);
    expect(own).toMatchObject({ base: null, earned: 50 });
    const view = await service.commission(one, own?.id ?? "");
    expect(view.detail).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/:1000\b/);
  });

  it("stay as promised once they run, and warn of a second one for the same sales", async () => {
    const { admin, plan, start, service, clock } = await setup();
    const id = await start(plan());
    await expect(service.savePlan(admin, null, plan({ code: "X" }))).rejects.toMatchObject({
      fieldErrors: { details: ["taken"] },
    });
    const { version, state: _s, history: _h, id: _i, ...stored } = await service.plan(admin, id);
    await expect(
      service.savePlan(admin, id, { ...stored, code: "NEW" }, version),
    ).rejects.toMatchObject({ code: "conflict" });
    await service.savePlan(admin, id, { ...stored, description: "Team" }, version);
    await expect(service.savePlan(admin, id, stored, version)).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(service.removePlan(admin, id)).rejects.toMatchObject({ code: "not_found" });

    const second = await service.savePlan(admin, null, plan({ name: "Again", code: "D-2" }));
    expect(await service.activate(admin, second)).toEqual({ overlaps: ["Deals"] });
    expect((await service.plan(admin, second)).state).toBe("draft");
    await service.removePlan(admin, second);
    const empty = await service.savePlan(
      admin,
      null,
      plan({ name: "Empty", code: "E", recipients: [] }),
    );
    await expect(service.activate(admin, empty)).rejects.toMatchObject({
      fieldErrors: { recipients: ["recipients"] },
    });
    await service.endPlan(admin, id);
    expect((await service.plans(admin)).map(({ name, state }) => [name, state])).toEqual([
      ["Empty", "draft"],
      ["Deals", "ended"],
    ]);
    expect(clock.now).toBeInstanceOf(Date);
    const { modules } = await service.choices(admin);
    expect(modules.map(({ module }) => module)).toContain("Deals");
  });
});
