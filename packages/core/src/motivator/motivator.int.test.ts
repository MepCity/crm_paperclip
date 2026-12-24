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
  previewHierarchy,
  putFieldPermissions,
  saveHierarchy,
  setMemberAccess,
  updateProfile,
} from "../access";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { recordStoreOf } from "../records/fixture/people";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import type { ChannelInput, GameInput, KpiInput, SlideInput, TargetInput } from "./model";
import { createMotivatorService } from "./service";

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

const WON: KpiInput = {
  name: "Won amount",
  module: "Deals",
  timeField: "Closing_Date",
  recipient: "Owner",
  criteria: { field: "Stage", comparator: "equal", value: "Closed Won" } as never,
  points: { kind: "field", field: "Amount" },
};
const COUNT: KpiInput = {
  ...WON,
  name: "Deals",
  criteria: null,
  points: { kind: "fixed", value: 5 },
};

/** An administrator, a manager and two people below the manager, in May 2026. */
async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const manager = (await listRoles(admin)).find((role) => role.name === "Manager");
  if (!manager) throw new Error("No manager role");
  const rep = await createRole(admin, { name: "Rep", parentRoleId: manager.id });
  const boss = (await addAccessTestMember(admin, { role: "Manager" })).ctx;
  const one = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const two = (await addAccessTestMember(admin, { role: "Rep" })).ctx;
  const everybody = [admin, boss, one, two].map((ctx) => ctx.userId);
  const records = createFixtureRecordService(admin, {
    system: true,
    listMemberIds: async () => everybody,
  });
  const account = await records.create("Accounts", { Account_Name: "Firm" } as never);
  const deal = (owner: OrgContext, Amount: number, extra: Record<string, unknown> = {}) =>
    records.create("Deals", {
      Deal_Name: "Deal",
      Account_Name: { module: "Accounts", id: account.id },
      Owner: owner.userId,
      Stage: "Closed Won",
      Closing_Date: "2026-05-15",
      Amount,
      ...extra,
    } as never);
  const clock = { now: new Date("2026-05-20T09:00:00Z") };
  const service = createMotivatorService({ now: () => clock.now });
  await service.setEnabled(admin, true);
  return { admin, boss, one, two, rep, records, deal, clock, service };
}
const target = (kpiId: string, entries: TargetInput["entries"]): TargetInput => ({
  name: "May",
  kpiId,
  unit: "month",
  badge: "star",
  entries,
});
const game = (kpis: string[], participants: string[], changes: Partial<GameInput> = {}) => ({
  name: "Race",
  description: "",
  kind: "users" as const,
  kpis,
  participants,
  viewers: [],
  from: "2026-05-20",
  to: "2026-05-20",
  repeat: null,
  ...changes,
});
const user = (ctx: OrgContext) => `user:${ctx.userId}`;

describe("targets", () => {
  it("add up like a report and show each person what their records show them", async () => {
    const { admin, boss, one, two, rep, deal, service } = await setup();
    await deal(one, 100.1);
    await deal(one, 200.2);
    await deal(two, 50, { Closing_Date: "2026-05-31" });
    await deal(two, 999, { Stage: "Qualification" });
    await deal(two, 999, { Closing_Date: "2026-06-01" });
    const team = await service.saveTeam(admin, null, {
      name: "Blue",
      leadId: boss.userId,
      members: [one.userId, two.userId],
    });
    const kpi = await service.saveKpi(admin, null, WON);
    await service.saveTarget(
      admin,
      null,
      target(kpi, [
        { node: "company", amount: 1000 },
        { node: `role:${rep.id}`, amount: 350 },
        { node: `team:${team}`, amount: 400 },
        { node: user(one), amount: 300 },
        { node: user(two), amount: 300 },
      ]),
    );
    const seen = async (ctx: OrgContext) =>
      (await service.home(ctx)).targets.flatMap(({ rows }) =>
        rows.map((row) => [row.node.split(":")[0], row.achieved, row.state]),
      );
    expect(await seen(admin)).toEqual([
      ["company", 350.3, "off_track"],
      ["role", 350.3, "achieved"],
      ["team", 350.3, "on_track"],
      ["user", 300.3, "achieved"],
      ["user", 50, "off_track"],
    ]);
    // The lead's role stands above both, but the company also holds the administrator.
    expect(await seen(boss)).toEqual([
      ["company", null, null],
      ["role", 350.3, "achieved"],
      ["team", 350.3, "on_track"],
      ["user", 300.3, "achieved"],
      ["user", 50, "off_track"],
    ]);
    expect(await seen(one)).toEqual([
      ["company", null, null],
      ["role", null, null],
      ["team", 350.3, "on_track"],
      ["user", 300.3, "achieved"],
    ]);
    const view = await service.kpiView(admin, kpi, "month");
    expect(view).toMatchObject({ measure: "money", change: null, partial: false });
    expect(view.trend.at(-1)).toEqual({ from: "2026-05-01", to: "2026-05-31", points: 350.3 });
    expect(view.users.map((row) => row.points)).toEqual([300.3, 50]);
  });

  it("keep a badge when the period is over, whatever happens to the records later", async () => {
    const { admin, one, two, deal, records, clock, service } = await setup();
    const won = await deal(one, 100);
    const kpi = await service.saveKpi(admin, null, WON);
    const id = await service.saveTarget(
      admin,
      null,
      target(kpi, [
        { node: user(one), amount: 100 },
        { node: user(two), amount: 100 },
      ]),
    );
    expect(await service.achievements(one)).toEqual([]);
    clock.now = new Date("2026-07-02T09:00:00Z");
    await service.freezeDue(admin);
    await records.delete("Deals", [won.id]);
    await service.freezeDue(admin);
    await service.removeTarget(admin, id);
    expect(await service.achievements(one)).toMatchObject([
      { kind: "badge", name: "May", badge: "star", points: 100, from: "2026-05-01" },
    ]);
    expect(await service.achievements(two)).toEqual([]);
    const { rows } = await withOrg(admin, (tx) =>
      tx.execute(sql`SELECT from_day::text AS day FROM motivator_results
        WHERE organization_id = ${admin.orgId} ORDER BY 1`),
    );
    expect(rows.map((row) => row.day)).toEqual(["2026-05-01", "2026-06-01"]);
  });
});

describe("games", () => {
  it("rank the players by round and give the winner a trophy", async () => {
    const { admin, boss, one, two, deal, clock, service } = await setup();
    const won = await service.saveKpi(admin, null, WON);
    const count = await service.saveKpi(admin, null, COUNT);
    const id = await service.saveGame(
      admin,
      null,
      game([won, count], [one.userId, two.userId], { repeat: { unit: "day", rounds: 3 } }),
    );
    await deal(one, 100, { Closing_Date: "2026-05-20" });
    await deal(two, 40, { Closing_Date: "2026-05-20" });
    await deal(two, 40, { Closing_Date: "2026-05-20", Stage: "Qualification" });
    await deal(two, 300, { Closing_Date: "2026-05-21" });
    const first = await service.game(admin, id);
    expect(first.kpis.map((kpi) => kpi.measure)).toEqual(["money", "points"]);
    expect(first.played).toHaveLength(1);
    expect(first.played[0]).toMatchObject({ round: 1, running: true });
    expect(first.played[0]?.rows.map((row) => [row.id, row.rank, row.points, row.byKpi])).toEqual([
      [one.userId, 1, 105, [100, 5]],
      [two.userId, 2, 50, [40, 10]],
    ]);
    // Players see each other's points, but not what they are made of.
    expect(
      (await service.game(two, id)).played[0]?.rows.map((row) => [row.points, row.byKpi]),
    ).toEqual([
      [105, null],
      [50, [40, 10]],
    ]);
    // Nobody else learns that the game exists.
    await expect(service.game(boss, id)).rejects.toMatchObject({ code: "not_found" });
    expect((await service.home(boss)).games).toEqual([]);

    clock.now = new Date("2026-05-21T09:00:00Z");
    await service.freezeDue(admin);
    await deal(two, 5000, { Closing_Date: "2026-05-20" });
    const second = await service.game(two, id);
    expect(second.played.map((round) => [round.round, round.running])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(second.played[1]?.rows[0]).toMatchObject({ id: one.userId, points: 105 });
    expect(second.overall.map((row) => [row.id, row.points])).toEqual([
      [two.userId, 355],
      [one.userId, 105],
    ]);
    expect(await service.achievements(one)).toMatchObject([
      { kind: "trophy", name: "Race", round: 1, points: 105 },
    ]);

    await expect(service.removeGame(admin, id)).rejects.toMatchObject({
      messageKey: "motivatorStarted",
    });
    await expect(
      service.saveKpi(admin, count, { ...COUNT, points: { kind: "fixed", value: 500 } }),
    ).rejects.toMatchObject({ messageKey: "motivatorInUse" });
    expect(await service.saveKpi(admin, count, { ...COUNT, name: "All deals" })).toBe(count);
    await service.endGame(admin, id);
    expect((await service.home(two)).games).toMatchObject([
      { state: "completed", rounds: 2, to: "2026-05-21" },
    ]);
    expect((await service.achievements(two)).map((one) => one.round)).toEqual([2, 1]);
  });

  it("let teams play and nobody for two of them", async () => {
    const { admin, boss, one, two, deal, service } = await setup();
    const kpi = await service.saveKpi(admin, null, WON);
    const team = (name: string, leadId: string | null, ...members: OrgContext[]) =>
      service.saveTeam(admin, null, { name, leadId, members: members.map((ctx) => ctx.userId) });
    const blue = await team("Blue", boss.userId, one);
    const red = await team("Red", null, two);
    const both = await team("Both", null, one, two);
    const teams = { kind: "teams" as const };
    await expect(
      service.saveGame(admin, null, game([kpi], [blue, both], teams)),
    ).rejects.toMatchObject({ fieldErrors: { participants: ["two_teams"] } });
    const id = await service.saveGame(admin, null, game([kpi], [blue, red], teams));
    await deal(boss, 900, { Closing_Date: "2026-05-20" });
    await deal(two, 10, { Closing_Date: "2026-05-20" });
    // The lead opens the game, but their own deals do not count.
    expect((await service.game(boss, id)).played[0]?.rows).toMatchObject([
      { name: "Red", points: 10, own: false },
      { name: "Blue", points: 0, own: true },
    ]);
    await expect(
      service.saveTeam(admin, red, { name: "Red", leadId: null, members: [one.userId] }),
    ).rejects.toMatchObject({ fieldErrors: { members: ["two_teams"] } });
    await expect(service.removeTeam(admin, red)).rejects.toMatchObject({
      messageKey: "motivatorInUse",
    });
    await expect(service.removeKpi(admin, kpi)).rejects.toMatchObject({
      messageKey: "motivatorInUse",
    });
    expect(await service.removeTeam(admin, both)).toBe("Both");
  });
});

describe("rights", () => {
  it("keep the points of a hidden field from everybody it is hidden from", async () => {
    const { admin, one, two, deal, service } = await setup();
    const standard = (await listProfiles(admin)).find((profile) => profile.kind === "standard");
    const own = await cloneProfile(admin, {
      sourceProfileId: standard?.id ?? "",
      name: "No amounts",
    });
    await putFieldPermissions(admin, {
      profileId: own.id,
      module: "Deals",
      fields: [{ field: "Amount", access: "hidden" }],
    });
    const role = (await listRoles(admin)).find((one) => one.name === "Rep");
    await setMemberAccess(admin, { userId: one.userId, profileId: own.id, roleId: role?.id ?? "" });
    await deal(one, 100, { Closing_Date: "2026-05-20" });
    const kpi = await service.saveKpi(admin, null, WON);
    await service.saveTarget(admin, null, target(kpi, [{ node: user(one), amount: 300 }]));
    const id = await service.saveGame(admin, null, game([kpi], [one.userId, two.userId]));
    const viewer = { ...one, accessVersion: undefined };
    expect((await service.home(viewer)).targets[0]?.rows).toMatchObject([
      { goal: 300, achieved: null, state: null },
    ]);
    expect((await service.game(viewer, id)).played[0]?.rows).toMatchObject([
      { rank: 1, points: null, byKpi: null },
      { rank: 2, points: null, byKpi: null },
    ]);
  });

  it("leave administration to its permission and organizations apart", async () => {
    const { admin, one, service } = await setup();
    const other = await setup();
    const kpi = await service.saveKpi(admin, null, WON);
    for (const work of [
      () => service.setup(one),
      () => service.modules(one),
      () => service.setEnabled(one, false),
      () => service.saveKpi(one, null, { ...WON, name: "Mine" }),
      () => service.kpiView(one, kpi, "month"),
    ])
      await expect(work()).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.removeKpi(other.admin, kpi)).rejects.toMatchObject({ code: "not_found" });
    await expect(
      service.saveTarget(other.admin, null, target(kpi, [{ node: "company", amount: 1 }])),
    ).rejects.toMatchObject({ fieldErrors: { kpiId: ["required"] } });
    expect((await service.setup(other.admin)).kpis).toEqual([]);
  });

  it("refuse what cannot be counted", async () => {
    const { admin, one, two, service } = await setup();
    const refused = (work: Promise<unknown>, path: string, code: string) =>
      expect(work).rejects.toMatchObject({ fieldErrors: { [path]: [code] } });
    const save = (changes: object) => service.saveKpi(admin, null, { ...WON, ...changes });
    await refused(save({ timeField: "Amount" }), "timeField", "required");
    await refused(save({ recipient: "Deal_Name" }), "recipient", "required");
    await refused(save({ points: { kind: "field", field: "Stage" } }), "points", "required");
    const kpi = await save({});
    await refused(save({ name: "WON AMOUNT" }), "name", "taken");
    const play = (changes: Partial<GameInput>) =>
      service.saveGame(admin, null, game([kpi], [one.userId, two.userId], changes));
    await refused(play({ from: "2026-05-19" }), "from", "past");
    await refused(play({ to: "2026-05-01" }), "to", "before_start");
    await refused(
      play({ to: "2026-05-28", repeat: { unit: "week", rounds: 2 } }),
      "repeat",
      "overlap",
    );
    await refused(play({ participants: [one.userId] }), "participants", "two");
    await service.setEnabled(admin, false);
    expect(await service.home(one)).toMatchObject({ enabled: false, targets: [], games: [] });
    await expect(play({})).rejects.toMatchObject({ messageKey: "motivatorOff" });
  });
});

it("stays cheap with 50,000 records", async () => {
  const { admin, one, two, deal, service } = await setup();
  const { id } = await deal(one, 10.5);
  const store = await recordStoreOf(admin);
  const deals = store.modules.get("Deals");
  const first = deals?.records.get(id);
  if (!deals || !first) throw new Error("No deal");
  const records = new Map(deals.records);
  for (let n = 1; n < 50_000; n++) {
    const copy = String(BigInt(id) + BigInt(n));
    records.set(copy, {
      ...first,
      id: copy,
      fields: { ...first.fields, Owner: n % 2 ? one.userId : two.userId },
    });
  }
  store.modules = new Map(store.modules).set("Deals", { ...deals, records });
  const won = await service.saveKpi(admin, null, WON);
  const count = await service.saveKpi(admin, null, COUNT);
  await service.saveTarget(admin, null, target(won, [{ node: "company", amount: 1 }]));
  const played = await service.saveGame(
    admin,
    null,
    game([won, count], [one.userId, two.userId], { to: "2026-05-31" }),
  );
  const timed = async (work: () => Promise<unknown>) => {
    const start = performance.now();
    await work();
    return Math.round(performance.now() - start);
  };
  const cold = await timed(async () => {
    expect((await service.home(admin)).targets[0]?.rows[0]?.achieved).toBe(525_000);
    await service.game(admin, played);
  });
  const warm = await timed(async () => {
    await service.home(one);
    await service.game(one, played);
  });
  console.info(`Motivator with 50,000 records: ${cold} ms, again ${warm} ms`);
  expect(cold).toBeLessThan(10_000);
  expect(warm).toBeLessThan(1_000);
});

describe("channels for a big screen", () => {
  const channel = (slides: SlideInput[], changes: Partial<ChannelInput> = {}): ChannelInput => ({
    ...{ name: "Hall", slides, everyone: false, viewers: [] },
    ...changes,
  });
  /** Two won deals of May and one of April, with one slide of every kind. */
  async function hall() {
    const all = await setup();
    const { admin, one, two, deal, service } = all;
    await deal(one, 300);
    await deal(two, 100);
    await deal(one, 200, { Closing_Date: "2026-04-10" });
    const kpi = await service.saveKpi(admin, null, WON);
    const goal = await service.saveTarget(
      admin,
      null,
      target(kpi, [{ node: "company", amount: 1000 }]),
    );
    const race = await service.saveGame(
      admin,
      null,
      game([kpi], [one.userId, two.userId], { to: "2026-05-31" }),
    );
    const slides: SlideInput[] = [
      { kind: "kpi", id: kpi, unit: "month", seconds: 10 },
      { kind: "leaderboard", id: kpi, unit: "month", seconds: 20 },
      { kind: "target", id: goal, unit: null, seconds: 30 },
      { kind: "game", id: race, unit: null, seconds: 40 },
    ];
    return { ...all, kpi, goal, race, slides };
  }

  it("shows its viewers the shared numbers, whatever they may see elsewhere", async () => {
    const { admin, boss, one, two, service, slides } = await hall();
    const id = await service.saveChannel(admin, null, channel(slides, { viewers: [one.userId] }));
    const view = await service.channel(one, id);
    expect(view).toMatchObject({ name: "Hall", slides: [{}, {}, {}, {}] });
    expect(view.slides.map(({ seconds }) => seconds)).toEqual([10, 20, 30, 40]);
    expect(view.slides[0]).toMatchObject({
      kind: "kpi",
      name: "Won amount",
      // 400 in May after 200 in April.
      view: { measure: "money", change: 100, partial: false },
    });
    expect(view.slides[1]).toMatchObject({
      view: {
        users: [
          { id: one.userId, points: 300, change: 50 },
          { id: two.userId, points: 100, change: null },
        ],
      },
    });
    expect(view.slides[2]).toMatchObject({
      target: { rows: [{ node: "company", goal: 1000, achieved: 400 }] },
    });
    expect(view.slides[3]).toMatchObject({
      game: { round: { number: 1 }, rows: [{ rank: 1 }, { rank: 1 }] },
    });
    // The same for everybody who watches, and nothing about who is asking.
    expect(await service.channel(admin, id)).toEqual(view);
    expect((await service.home(one)).channels).toEqual([{ id, name: "Hall" }]);

    // Nobody else learns that there is one.
    for (const other of [two, boss]) {
      await expect(service.channel(other, id)).rejects.toMatchObject({ code: "not_found" });
      expect((await service.home(other)).channels).toEqual([]);
    }
    await service.saveChannel(admin, id, channel(slides, { everyone: true }));
    expect((await service.channel(two, id)).slides).toHaveLength(4);
    const stranger = await createTestOrganization();
    await service.setEnabled(stranger.ctx, true);
    await expect(service.channel(stranger.ctx, id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("shares no number its author may not see", async () => {
    const { admin, one, two, service, slides } = await hall();
    const standard = (await listProfiles(admin)).find((row) => row.kind === "standard");
    const profile = await cloneProfile(admin, {
      sourceProfileId: standard?.id as string,
      name: "Motivator only",
    });
    await updateProfile(admin, {
      profileId: profile.id,
      permissions: {
        ...profile.permissions,
        admin: { ...profile.permissions.admin, manageMotivator: true },
      },
    });
    const limited = (await addAccessTestMember(admin, { role: "Rep", profile: profile.id })).ctx;
    const everyone = { everyone: true };
    const id = await service.saveChannel(admin, null, channel(slides, everyone));
    expect((await service.channel(two, id)).slides[0]).toMatchObject({ view: { partial: false } });

    // They see nobody's deals, so the channel they save adds up nobody's.
    await service.saveChannel(limited, id, channel(slides, everyone));
    const small = await service.channel(one, id);
    expect(small.slides[0]).toMatchObject({ view: { partial: true, users: [] } });
    expect(small.slides[2]).toMatchObject({ target: { rows: [{ achieved: null }] } });

    await putFieldPermissions(admin, {
      profileId: profile.id,
      module: "Deals",
      fields: [{ field: "Amount", access: "hidden" }],
    });
    const hidden = await service.channel(one, id);
    expect(hidden.slides.slice(0, 2)).toMatchObject([{ view: null }, { view: null }]);
    expect(hidden.slides[3]).toMatchObject({
      game: { rows: [{ points: null }, { points: null }] },
    });

    // A manager may change every channel, but watches only what is shared with them.
    await service.saveChannel(admin, id, channel(slides));
    await expect(service.channel(limited, id)).rejects.toMatchObject({ code: "not_found" });
    expect((await service.setup(limited)).screens).toMatchObject([{ id, sharedBy: admin.userId }]);
  });

  it("is made by managers of the area only and checks what it is given", async () => {
    const { admin, one, service, slides, kpi } = await hall();
    const code = (work: Promise<unknown>) =>
      work.then(
        () => null,
        (error: { fieldErrors?: unknown; code: string }) => error.fieldErrors ?? error.code,
      );
    expect(await code(service.saveChannel(one, null, channel(slides)))).toBe("permission_denied");
    const id = await service.saveChannel(admin, null, channel(slides));
    expect(await code(service.saveChannel(one, id, channel(slides)))).toBe("permission_denied");
    expect(await code(service.removeChannel(one, id))).toBe("permission_denied");
    const slide = { kind: "kpi" as const, id: kpi, unit: "month" as const, seconds: 10 };
    const save = (value: ChannelInput) => code(service.saveChannel(admin, null, value));
    expect(await save(channel([]))).toEqual({ slides: ["required"] });
    expect(await save(channel(slides))).toEqual({ name: ["taken"] });
    expect(await save(channel([{ ...slide, seconds: 4 }]))).toEqual({ slides: ["seconds"] });
    expect(await save(channel([{ ...slide, unit: null }]))).toEqual({ slides: ["required"] });
    expect(await save(channel([{ ...slide, id: "00000000-0000-4000-8000-000000000000" }]))).toEqual(
      { slides: ["required"] },
    );
    expect(await save(channel([slide], { name: "Else", viewers: ["nobody"] }))).toEqual({
      viewers: ["required"],
    });
  });

  it("goes on without a source that was deleted, and stops with the area", async () => {
    const { admin, service, slides, goal } = await hall();
    const id = await service.saveChannel(admin, null, channel(slides));
    await service.removeTarget(admin, goal);
    expect((await service.channel(admin, id)).slides.map(({ kind }) => kind)).toEqual([
      "kpi",
      "leaderboard",
      "game",
    ]);
    await service.setEnabled(admin, false);
    await expect(service.channel(admin, id)).rejects.toMatchObject({ code: "not_found" });
    await service.setEnabled(admin, true);
    expect(await service.removeChannel(admin, id)).toBe("Hall");
    await expect(service.channel(admin, id)).rejects.toMatchObject({ code: "not_found" });
  });
});

it("counts for a role whoever is below its people in the chosen hierarchy", async () => {
  const { admin, boss, one, two, rep, deal, service } = await setup();
  await deal(one, 100);
  await deal(two, 10);
  await deal(boss, 1);
  const manager = (await listRoles(admin)).find(({ name }) => name === "Manager")?.id;
  const kpi = await service.saveKpi(admin, null, WON);
  await service.saveTarget(
    admin,
    null,
    target(kpi, [
      { node: `role:${manager}`, amount: 1000 },
      { node: `role:${rep.id}`, amount: 1000 },
    ]),
  );
  const achieved = async (ctx: OrgContext) =>
    (await service.home(ctx)).targets.flatMap(({ rows }) => rows.map((row) => row.achieved));
  expect(await achieved(admin)).toEqual([111, 110]);
  await setMemberAccess(admin, { userId: boss.userId, reportsTo: one.userId });
  await setMemberAccess(admin, { userId: two.userId, reportsTo: boss.userId });
  const reporting = { kind: "reporting", unmanaged: "administrators" } as const;
  await saveHierarchy(admin, reporting, (await previewHierarchy(admin, reporting)).version);
  expect(await achieved(admin)).toEqual([11, 111]);
});
