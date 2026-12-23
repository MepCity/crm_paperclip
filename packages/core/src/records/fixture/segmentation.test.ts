import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { ConflictError, ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordData, RecordInput } from "../contract";
import {
  boundScore,
  labelOf,
  rankedScores,
  type SegmentationInput,
  STANDARD_LABELS,
  standardRanges,
} from "../segmentation";
import { createFixtureRecordService } from "./index";
import { loadedStore } from "./open-store";
import { SegmentationService } from "./segmentation-service";

let next = 0;
const context = (role: OrgContext["role"] = "admin"): OrgContext => ({
  orgId: `segment-org-${++next}`,
  orgSlug: "segment",
  orgName: "Segment",
  userId: "user-1",
  role,
});
const labels = (maxScore = 5) =>
  STANDARD_LABELS.map((id) => ({ id, name: id, ...standardRanges(id, maxScore) }));
const input = (patch: Partial<SegmentationInput> = {}): SegmentationInput => ({
  name: "Buyers",
  description: "",
  module: "Accounts",
  criteria: null,
  source: "Deals",
  sourceCriteria: null,
  link: "Account_Name",
  recencyField: "Closing_Date",
  frequencyField: null,
  monetaryField: "Amount",
  maxScore: 5,
  method: "automatic",
  bounds: { recency: [], frequency: [], monetary: [] },
  labels: labels(),
  ...patch,
});
const when = (field: string, comparator: "contains" | "equal", value: string) => ({
  rows: [{ field, comparator, value }],
  pattern: "1",
});

/** An organization whose accounts are only those a test makes. */
async function setup(now = new Date("2026-06-15T09:00:00Z")) {
  const ctx = context();
  let time = now;
  const records = createFixtureRecordService(ctx, { system: true });
  const service = new SegmentationService(ctx, { now: () => time });
  await service.list();
  const store = loadedStore(ctx.orgId);
  if (!store) throw new Error("Store missing");
  const modules = new Map(store.modules);
  for (const name of ["Accounts", "Deals"]) {
    const module = modules.get(name);
    if (module) modules.set(name, { ...module, records: new Map() });
  }
  store.modules = modules;
  const account = (name: string, fields: RecordInput = {}) =>
    records.create("Accounts", { Account_Name: name, ...fields });
  const deal = (to: RecordData, day: string | null, amount: number | null, name = "Order") =>
    records.create("Deals", {
      Deal_Name: name,
      Account_Name: { module: "Accounts", id: to.id },
      Stage: "Qualification",
      Closing_Date: day,
      Amount: amount,
    });
  const settled = async (id: string) => {
    for (;;) {
      const { run } = await service.get(id);
      if (run?.finishedAt) return run;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const publish = async (patch: Partial<SegmentationInput> = {}) => {
    const { id } = await service.save(input(patch));
    await service.publish(id);
    await settled(id);
    return id;
  };
  const scores = async ({ id }: RecordData) => {
    const { fields } = await records.get("Accounts", id);
    return [
      fields.Segment__s,
      fields.Recency_Score__s,
      fields.Frequency_Score__s,
      fields.Monetary_Score__s,
    ];
  };
  return {
    ...{ ctx, records, service, store, account, deal, settled, publish, scores },
    pass: (hours: number) => {
      time = new Date(time.getTime() + hours * 3_600_000);
    },
  };
}
const NONE = [null, null, null, null];

describe("scores", () => {
  it("splits the values in equal parts and gives equal values the same, better score", () => {
    const scores = rankedScores([10, 9, 8, 7, 6, 5, 4, 3, 2, 1], 5);
    expect([10, 9, 8, 3, 2, 1].map((value) => scores.get(value))).toEqual([5, 5, 4, 2, 1, 1]);
    expect([...rankedScores([7, 7, 7], 5).values()]).toEqual([5]);
    expect([...rankedScores([4, 4, 4, 1], 4)]).toEqual([
      [4, 4],
      [1, 1],
    ]);
    expect(rankedScores([-50, 0, 20], 3).get(-50)).toBe(1);
  });

  it("reads limits from the best score down, and takes the first label that fits", () => {
    expect([0, 30, 31, 400].map((days) => boundScore(days, [30, 90], true))).toEqual([3, 3, 2, 1]);
    expect([500, 100, 99].map((sum) => boundScore(sum, [500, 100], false))).toEqual([3, 2, 1]);
    expect(labelOf(labels(), [5, 5, 5])?.id).toBe("champion");
    expect(labelOf(labels(), [1, 1, 1])?.id).toBe("lost");
    expect(labelOf(labels(), [1, 2, 1])).toBeNull();
    for (const label of labels(3))
      for (const range of [label.recency, label.frequency, label.monetary]) {
        expect(range[0]).toBeLessThanOrEqual(range[1]);
        expect(range[1]).toBeLessThanOrEqual(3);
      }
  });
});

describe("segmentation", () => {
  it("shows a segment only once it is published, and lists can filter by it", async () => {
    const { records, service, account, deal, publish, scores } = await setup();
    const good = await account("Good");
    const poor = await account("Poor");
    const none = await account("None");
    for (const day of ["2026-06-10", "2026-06-01", "2026-05-01"]) await deal(good, day, 1000);
    await deal(poor, "2025-01-10", 10);
    expect((await records.get("Accounts", good.id)).fields).not.toHaveProperty("Segment__s");
    const id = await publish();
    expect(await scores(good)).toEqual(["champion", 5, 5, 5]);
    expect(await scores(poor)).toEqual([null, 3, 3, 3].map((v, i) => (i ? v : "attention")));
    expect(await scores(none)).toEqual(NONE);
    const found = async (value: string) =>
      (
        await records.list("Accounts", {
          viewId: "all-accounts",
          page: 1,
          perPage: 10,
          filters: { field: "Segment__s", comparator: "equal", value },
        } as never)
      ).records.map((record) => record.id);
    expect(await found("champion")).toEqual([good.id]);
    // A new name shows at once, without a new count.
    const before = await service.get(id);
    await service.save(
      input({ labels: labels().map((l) => (l.id === "champion" ? { ...l, name: "Star" } : l)) }),
      { id, revision: before.revision },
    );
    expect((await service.get(id)).run).toEqual(before.run);
    expect(await found("Star")).toEqual([good.id]);
    expect(await found("champion")).toEqual([]);
    await service.unpublish(id);
    expect(await scores(good)).toEqual(NONE);
  });

  it("says how it treats empty, negative, future, foreign and deleted values", async () => {
    const { records, account, deal, publish, scores, store } = await setup();
    const manual = {
      method: "manual" as const,
      maxScore: 3,
      labels: labels(3),
      bounds: { recency: [30, 90], frequency: [3, 2], monetary: [1000, 100] },
    };
    const undated = await account("Undated");
    await deal(undated, "2026-06-01", 5000);
    const future = await account("Future");
    await deal(future, "2027-01-01", 100);
    const refund = await account("Refund");
    await deal(refund, "2026-05-01", 1500);
    await deal(refund, "2026-05-02", -1450);
    const partly = await account("Partly");
    await deal(partly, "2026-06-01", null);
    await deal(partly, "2026-06-02", 100);
    const foreign = await account("Foreign");
    const dollars = await deal(foreign, "2026-06-01", 30);
    const thrown = await account("Thrown");
    await deal(thrown, "2026-06-01", 5000);
    const gone = await deal(thrown, "2026-06-02", 5000);
    await records.delete("Deals", [gone.id]);
    // Written straight into the store: a deal always has a date, and rates need a second currency.
    const deals = new Map(store.modules.get("Deals")?.records);
    const change = (id: string, fields: Record<string, unknown>) => {
      const record = deals.get(id) as RecordData;
      deals.set(id, { ...record, fields: { ...record.fields, ...fields } } as RecordData);
    };
    for (const { id, fields } of [...deals.values()])
      if ((fields.Account_Name as { id: string }).id === undated.id)
        change(id, { Closing_Date: null });
    change(dollars.id, { Exchange_Rate: 40 });
    const module = store.modules.get("Deals");
    if (module) store.modules = new Map(store.modules).set("Deals", { ...module, records: deals });

    await publish(manual);
    expect(await scores(undated)).toEqual(NONE);
    expect((await scores(future)).slice(1)).toEqual([3, 1, 2]);
    expect((await scores(refund)).slice(1)).toEqual([2, 2, 1]);
    expect((await scores(partly)).slice(1)).toEqual([3, 2, 2]);
    expect((await scores(foreign)).slice(1)).toEqual([3, 1, 3]);
    expect((await scores(thrown)).slice(1)).toEqual([3, 1, 3]);
  });

  it("counts only what meets the conditions, and by a number of the record when asked", async () => {
    const { account, deal, publish, scores } = await setup();
    const a = await account("Steel A", { Employees: 900 });
    const b = await account("Steel B", { Employees: 5 });
    const c = await account("Steel C");
    const wood = await account("Wood", { Employees: 5 });
    for (const to of [a, b, c, wood]) await deal(to, "2026-06-01", 100, "Order");
    await deal(b, "2026-06-01", 9000, "Test");
    await publish({
      criteria: when("Account_Name", "contains", "Steel"),
      sourceCriteria: when("Deal_Name", "equal", "Order"),
      frequencyField: "Employees",
    });
    expect((await scores(a)).slice(1)).toEqual([5, 5, 5]);
    expect((await scores(b)).slice(1)).toEqual([5, 3, 5]);
    expect(await scores(c)).toEqual(NONE);
    expect(await scores(wood)).toEqual(NONE);
  });

  it("counts again every day, keeps the former scores, and lets edits be", async () => {
    const { records, service, account, deal, publish, pass, settled, scores } = await setup();
    const a = await account("A");
    const b = await account("B");
    await deal(a, "2026-06-01", 100);
    await deal(b, "2026-06-02", 200);
    const id = await publish();
    expect((await scores(b)).slice(1)).toEqual([5, 5, 5]);
    await deal(a, "2026-06-10", 900);
    await records.update("Accounts", b.id, { Phone: "1" });
    expect((await scores(b)).slice(1)).toEqual([5, 5, 5]);
    pass(23);
    const { run } = await service.get(id);
    await service.resume();
    expect((await service.get(id)).run).toEqual(run);
    pass(1);
    await service.resume();
    expect((await settled(id)).id).not.toBe(run?.id);
    expect((await scores(b)).slice(1)).toEqual([3, 3, 3]);
    expect(await records.recordSegment("Accounts", b.id)).toMatchObject({
      segmentation: "Buyers",
      previous: [5, 5, 5],
      scores: [3, 3, 3],
      details: { lastDay: "2026-06-02", count: 1, total: 200 },
    });
  });

  it("goes on with a count that a restart interrupted", async () => {
    const { service, store, account, deal, publish, scores } = await setup();
    const a = await account("A");
    await deal(a, "2026-06-01", 100);
    const id = await publish();
    const segmentation = await service.get(id);
    await deal(a, "2026-06-01", 100);
    store.segmentations = new Map([
      [
        id,
        {
          ...segmentation,
          run: { ...segmentation.run, id: "cut", done: 0, finishedAt: null } as never,
        },
      ],
    ]);
    await service.resume();
    expect((await service.get(id)).run).toMatchObject({ id: "cut", done: 1, total: 1 });
    expect((await scores(a))[0]).toBe("champion");
  });

  it("publishes one at a time and hides scores of another scale", async () => {
    const { service, account, deal, publish, scores, settled } = await setup();
    const a = await account("A");
    await deal(a, "2026-06-01", 100);
    const first = await publish();
    const second = await publish({ name: "Three", maxScore: 3, labels: labels(3) });
    expect((await service.get(first)).status).toBe("unpublished");
    expect((await scores(a)).slice(1)).toEqual([3, 3, 3]);
    const { revision } = await service.get(second);
    await service.save(input({ name: "Three", maxScore: 4, labels: labels(4) }), {
      id: second,
      revision,
    });
    await settled(second);
    expect((await scores(a)).slice(1)).toEqual([4, 4, 4]);
    await expect(service.run(first)).rejects.toBeInstanceOf(ConflictError);
    await service.remove(second);
    expect(await scores(a)).toEqual(NONE);
  });

  it("refuses what it cannot count", async () => {
    const { service } = await setup();
    const refused = (patch: Partial<SegmentationInput>, field: string) =>
      expect(service.save(input({ name: "Other", ...patch }))).rejects.toMatchObject({
        constructor: ValidationError,
        fieldErrors: { [field]: expect.anything() },
      });
    const { id, revision } = await service.save(input());
    await refused({ name: "buyers" }, "name");
    await refused({ name: "" }, "name");
    await refused({ source: "Leads" }, "module");
    await refused({ link: "Contact_Name" }, "module");
    await refused({ recencyField: "Amount" }, "recencyField");
    await refused({ monetaryField: "Deal_Name" }, "monetaryField");
    await refused({ criteria: when("Segment__s", "equal", "x") }, "criteria");
    await refused({ maxScore: 3 }, "labels");
    const manual = { method: "manual" as const, maxScore: 3, labels: labels(3) };
    await refused(
      { ...manual, bounds: { recency: [90, 30], frequency: [3, 2], monetary: [2, 1] } },
      "bounds",
    );
    await refused(
      { ...manual, bounds: { recency: [30, 90], frequency: [3], monetary: [2, 1] } },
      "bounds",
    );
    await expect(
      service.save(input({ module: "Contacts", link: "Contact_Name" }), { id, revision }),
    ).rejects.toMatchObject({ fieldErrors: { module: expect.anything() } });
    await expect(service.save(input(), { id, revision: 9 })).rejects.toBeInstanceOf(ConflictError);
  });

  it("is for administrators, and shows totals only to who may see every record behind them", async () => {
    const { ctx, account, deal, publish } = await setup();
    const mine = await account("Mine");
    await deal(mine, "2026-06-01", 100);
    const id = await publish();
    const member = { ...ctx, userId: "user-2", role: "member" as const };
    const snapshot = (Deals: "private" | "public_read") =>
      buildAccessSnapshot({
        orgId: ctx.orgId,
        userId: member.userId,
        version: 1,
        profile: { id: "p", kind: "standard", permissions: standardPermissions() },
        fieldRows: [],
        roles: [
          { id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false },
          { id: "s", name: "Staff", parentRoleId: "r", shareWithPeers: false },
        ],
        members: [
          { userId: ctx.userId, roleId: "r", profileId: "a" },
          { userId: member.userId, roleId: "s", profileId: "p" },
        ],
        groupMembers: [],
        defaults: [
          { module: "Accounts", level: "public_read" },
          { module: "Deals", level: Deals },
        ],
        rules: [],
      });
    const access = async () => snapshot("private");
    await expect(new SegmentationService(member, { access }).list()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(new SegmentationService(member).unpublish(id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const seen = async (deals: "private" | "public_read") =>
      createFixtureRecordService(member, { access: async () => snapshot(deals) }).recordSegment(
        "Accounts",
        mine.id,
      );
    expect(await seen("private")).toMatchObject({ label: "champion", scores: [5, 5, 5] });
    expect(await seen("private")).not.toHaveProperty("details");
    expect(await seen("public_read")).toMatchObject({ details: { count: 1, total: 100 } });
    // Another organization has its own.
    expect(await new SegmentationService(context()).list()).toEqual([]);
  });

  it("counts 50,000 records while other work goes on", { timeout: 60_000 }, async () => {
    const { service, store, publish, records } = await setup();
    const accounts = new Map<string, RecordData>();
    const deals = new Map<string, RecordData>();
    for (let index = 0; index < 50_000; index++) {
      const id = String(600_000_000_000_000_000n + BigInt(index));
      accounts.set(id, { id, fields: { Account_Name: `A${index}`, Owner: { id: "user-1" } } });
      const day = `2026-0${1 + (index % 6)}-1${index % 10}`;
      const to = { module: "Accounts", id };
      deals.set(`7${id}`, {
        id: `7${id}`,
        fields: { Account_Name: to, Closing_Date: day, Amount: index },
      });
    }
    const modules = new Map(store.modules);
    for (const [name, rows] of [
      ["Accounts", accounts],
      ["Deals", deals],
    ] as const) {
      const module = modules.get(name);
      if (module) modules.set(name, { ...module, records: rows });
    }
    store.modules = modules;
    let turns = 0;
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      turns++;
    }, 1);
    const id = await publish();
    clearInterval(timer);
    expect(await service.get(id)).toMatchObject({ run: { done: 50_000, total: 50_000 } });
    const { fields } = await records.get("Accounts", [...accounts.keys()].at(-1) as string);
    expect(fields.Monetary_Score__s).toBe(5);
    console.info(`longest pause ${Math.round(longest)} ms in ${turns} turns`);
    expect(turns).toBeGreaterThan(50);
    expect(longest).toBeLessThan(1_500);
  });
});
