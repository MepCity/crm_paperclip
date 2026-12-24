import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAccessSnapshot, putModuleDefaults } from "../access";
import { createFixtureRecordService } from "../records/fixture";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { listMembers } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import type { UsagePeriod } from "../usage-period";
import { BlueprintRunner } from "./runner";
import { BlueprintSetup } from "./setup";
import { publishTestBlueprint, testDefinition, testTransition } from "./testing";

/** What the usage page says, against what PostgreSQL works out from the times of the events. */
describe("the usage of blueprints", () => {
  let db: Database;
  let pool: Pool;
  let admin: OrgContext;
  /** May set up blueprints here, but sees only the leads they own. */
  let member: OrgContext;
  let time = new Date("2026-11-30T21:30:00Z");
  const now = () => time;
  const at = (text: string) => {
    time = new Date(text);
  };
  const people = (ctx: OrgContext) => async () =>
    (await listMembers(ctx)).map(({ userId }) => userId);
  const system = (ctx: OrgContext) =>
    createFixtureRecordService(ctx, { system: true, now, listMemberIds: people(ctx) });
  const own = (ctx: OrgContext) =>
    createFixtureRecordService(ctx, {
      ...{ now, listMemberIds: people(ctx), access: () => getAccessSnapshot(ctx) },
    });
  const setup = new BlueprintSetup({
    ...{ now, assertManager: async () => {}, assignmentRules: async () => [] },
    records: own,
  });
  const runner = new BlueprintRunner({
    ...{ now, system },
    records: (ctx, { access, transition } = {}) =>
      createFixtureRecordService(ctx, {
        ...{ now, listMemberIds: people(ctx) },
        access: async () => access ?? getAccessSnapshot(ctx),
        ...(transition ? { transition } : {}),
      }),
  });
  const take = async (recordId: string, transitionId: string) => {
    const status = await runner.status(admin, "Leads", recordId);
    await runner.take(admin, {
      ...{ module: "Leads", recordId, transitionId },
      blueprintId: status?.blueprintId ?? "",
      version: status?.version ?? 0,
      from: status?.state.value ?? "",
    });
  };
  const lead = async (Last_Name: string, Owner = admin.userId) =>
    (await system(admin).create("Leads", { Last_Name, Company: "Kaya", Owner })).id;
  const id: Record<string, string> = {};
  let blueprint = "";
  let removed = "";

  /** The stays of the records: from one event of a record to the next, by the clock. */
  const STAYS = `WITH e AS (
      SELECT data->'stream'->>'recordId' AS record, data->'payload'->>'action' AS action,
        coalesce(data->'payload'->>'from', '') AS "from", coalesce(data->'payload'->>'to', '') AS "to",
        data->>'operationId' AS operation, (data->>'occurredAt')::timestamptz AS at,
        (data->>'sequence')::int AS seq, (data->>'ordinal')::int AS ord,
        data->'payload'->>'transitionId' AS transition
      FROM record_store_entries WHERE organization_id = $1 AND kind = 'history'
        AND data->>'kind' = 'blueprint_action' AND data->'payload'->>'blueprintId' = $2
    ), o AS (
      SELECT *, lag(at) OVER w AS before, lag(operation) OVER w AS operation_before
      FROM e WINDOW w AS (PARTITION BY record ORDER BY seq, ord)
    ), stays AS (
      SELECT record, "from" AS state, before AS start, at AS "end" FROM o
      WHERE action IN ('transition', 'moved')
        OR (action IN ('completed', 'left') AND operation IS DISTINCT FROM operation_before)
    )`;
  const sql = async <Row>(text: string, ...values: unknown[]) =>
    (await pool.query(`${STAYS} ${text}`, [admin.orgId, blueprint, ...values])).rows as Row[];
  const report = async (ctx = admin, period: UsagePeriod = "all", which = blueprint) => {
    const found = (await setup.usage(ctx, period)).find((item) => item.id === which);
    if (!found) throw new Error("The blueprint is missing.");
    return found;
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    pool = new Pool({ connectionString: url.toString() });
    url.username = "crm_app";
    url.password = "test-runtime";
    db = createDb(url.toString());
    const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
    installRecordPersistence(
      createRecordPersistence({
        ...{ repository: async () => repository, demoRecords: false },
        firstUser: async (ctx) => ctx.userId,
      }),
    );
    admin = { ...(await createTestOrganization()).ctx, timeZone: "Europe/Istanbul" };
    member = { ...(await addAccessTestMember(admin)).ctx, timeZone: "Europe/Istanbul" };
    await putModuleDefaults(admin, { defaults: [{ module: "Leads", level: "private" }] });
    const transitions = [
      testTransition("call", [""], "Contacted"),
      testTransition("pause", ["Contacted"], "Not Contacted"),
      testTransition("again", ["Not Contacted"], "Contacted"),
      testTransition("qualify", ["Contacted"], "Pre-Qualified"),
    ];
    blueprint = (await publishTestBlueprint(setup, admin, testDefinition(transitions))).id;

    // Half past midnight on 1 December in Istanbul, still November in UTC.
    at("2026-11-30T20:30:00Z");
    id.loops = await lead("Loops");
    id.stays = await lead("Stays", member.userId);
    id.binned = await lead("Binned");
    id.purged = await lead("Purged");
    at("2026-11-30T21:30:00Z");
    for (const name of ["loops", "stays", "binned", "purged"]) await take(id[name] ?? "", "call");
    // Contacted three times, with pauses between.
    at("2026-12-01T00:00:00Z");
    await take(id.loops, "pause");
    at("2026-12-01T06:00:00Z");
    await take(id.loops, "again");
    at("2026-12-03T06:00:00Z");
    await take(id.loops, "pause");
    at("2026-12-03T06:00:10Z");
    await take(id.loops, "again");
    at("2026-12-03T20:59:59Z");
    await take(id.loops, "qualify");
    // Starts anew and completes the process a second time, in the first second of the next day.
    await system(admin).update("Leads", id.loops, { Lead_Status: null });
    at("2026-12-03T21:00:00Z");
    await take(id.loops, "call");
    await take(id.loops, "qualify");
    at("2026-12-03T21:05:00Z");
    id.quick = await lead("Quick", member.userId);
    await take(id.quick, "call");
    await take(id.quick, "qualify");
    id.out = await lead("Out");
    at("2026-12-04T10:00:00Z");
    await setup.exclude(admin, blueprint, [id.out]);
    await system(admin).delete("Leads", [id.binned ?? ""]);
    await system(admin).delete("Leads", [id.purged ?? ""]);
    const bin = (await system(admin).recycleBin.list()).entries;
    await system(admin).recycleBin.purge(
      bin.filter(({ recordId }) => recordId === id.purged).map((entry) => entry.id),
    );
    // Another blueprint that is deleted while a record is inside.
    removed = (
      await publishTestBlueprint(
        setup,
        admin,
        testDefinition([testTransition("wake", ["Junk Lead"], "Contacted")]),
        "Short lived",
      )
    ).id;
    id.junk = (
      await system(admin).create("Leads", {
        ...{ Last_Name: "Junk", Company: "Kaya", Owner: admin.userId, Lead_Status: "Junk Lead" },
      })
    ).id;
    at("2026-12-04T11:00:00Z");
    await setup.remove(admin, removed);
    // The first one changes: a new name, and one transition is gone.
    const current = await setup.get(admin, blueprint);
    await setup.publish(admin, blueprint, current.revision, {
      head: { name: "Leads, new", description: "" },
      definition: testDefinition(transitions.filter((item) => item.id !== "again")),
    });
    at("2026-12-05T09:00:00Z");
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    await pool?.end();
    if (db) await closeDb(db);
  });

  it("counts entries, ends, steps and every stay like the database", async () => {
    const usage = await report();
    const [counts] = await sql<Record<string, string>>(`SELECT
        count(*) FILTER (WHERE action = 'entered') AS entered,
        count(*) FILTER (WHERE action = 'completed') AS completed,
        count(*) FILTER (WHERE action = 'left') AS left FROM e`);
    expect(usage).toMatchObject({
      ...{ name: "Leads, new", deleted: false },
      ...{ entered: 7, completed: 3, left: 1, active: 1, gone: 2 },
    });
    expect({
      ...{ entered: usage.entered, completed: usage.completed, left: usage.left },
    }).toEqual({
      ...{ entered: Number(counts?.entered), completed: Number(counts?.completed) },
      left: Number(counts?.left),
    });
    // Whoever went in is still inside, went out or was deleted.
    expect(usage.entered).toBe(usage.active + usage.completed + usage.left + usage.gone);

    const steps = await sql<{ id: string; n: string; records: string }>(
      `SELECT transition AS id, count(*) AS n, count(DISTINCT record) AS records FROM e
        WHERE action = 'transition' GROUP BY 1`,
    );
    expect(steps).toHaveLength(4);
    // "again" is no part of the blueprint any more, but it was taken.
    for (const { id: step, n, records } of steps)
      expect(usage.transitions.find((item) => item.id === step)).toMatchObject({
        ...{ count: Number(n), records: Number(records) },
      });

    const states = await sql<Record<string, string>>(`SELECT state, count(*) AS n,
        round(avg(extract(epoch FROM "end" - start))) AS average,
        min(extract(epoch FROM "end" - start)) AS shortest,
        max(extract(epoch FROM "end" - start)) AS longest FROM stays GROUP BY state`);
    expect(states).toHaveLength(3);
    for (const { state, n, average, shortest, longest } of states)
      expect(usage.states.find(({ value }) => value === state)?.time).toEqual({
        ...{ count: Number(n), average: Number(average) },
        ...{ shortest: Number(shortest), longest: Number(longest) },
      });
    expect(usage.states.find(({ value }) => value === "Contacted")).toMatchObject({
      ...{ active: 1, time: { count: 5 } },
    });
  });

  it("counts by the days of the reader", async () => {
    const zones = ["Europe/Istanbul", "UTC", "Pacific/Kiritimati", "Etc/GMT+12"];
    for (const timeZone of zones)
      for (const [period, from] of [
        ["today", "date_trunc('day', $4::timestamptz AT TIME ZONE $3)"],
        ["last7", "date_trunc('day', $4::timestamptz AT TIME ZONE $3) - interval '6 days'"],
        ["thisMonth", "date_trunc('month', $4::timestamptz AT TIME ZONE $3)"],
      ] as const) {
        const usage = await report({ ...admin, timeZone }, period);
        const [row] = await sql<Record<string, string>>(
          `SELECT (SELECT count(*) FROM e WHERE action = 'transition' AND at AT TIME ZONE $3 >= ${from}) AS steps,
             (SELECT count(*) FROM e WHERE action = 'entered' AND at AT TIME ZONE $3 >= ${from}) AS entered,
             (SELECT count(*) FROM stays WHERE "end" AT TIME ZONE $3 >= ${from}) AS stays`,
          ...[timeZone, time.toISOString()],
        );
        const sum = (list: readonly (number | undefined)[]) =>
          list.reduce<number>((total, value) => total + (value ?? 0), 0);
        expect([
          ...[timeZone, period, usage.entered],
          ...[
            sum(usage.transitions.map(({ count }) => count)),
            sum(usage.states.map((state) => state.time?.count)),
          ],
        ]).toEqual([
          ...[timeZone, period, Number(row?.entered)],
          ...[Number(row?.steps), Number(row?.stays)],
        ]);
      }
    // The four first calls were on 1 December in Istanbul and on 30 November in UTC.
    const calls = async (timeZone: string) =>
      (await report({ ...admin, timeZone }, "thisMonth")).transitions.find(
        (item) => item.id === "call",
      )?.count;
    expect([await calls("Europe/Istanbul"), await calls("UTC")]).toEqual([6, 2]);
    const before = await report({ ...admin, timeZone: "UTC" }, "lastMonth");
    expect(before.transitions.find((item) => item.id === "call")?.count).toBe(4);
  });

  it("adds up how long each record was in each state, the present stay too", async () => {
    const usage = await setup.usageRecords(admin, blueprint);
    const rows = await sql<{ record: string; state: string; n: string; seconds: string }>(
      `SELECT record, state, count(*) AS n, sum(extract(epoch FROM "end" - start)) AS seconds
        FROM (SELECT * FROM stays UNION ALL SELECT record, "to", max(at), $3::timestamptz FROM o
          WHERE record = $4 AND at = (SELECT max(at) FROM e WHERE record = $4) GROUP BY 1, 2) s
        WHERE record <> ALL($5) GROUP BY 1, 2`,
      ...[time.toISOString(), id.stays, [id.binned, id.purged]],
    );
    const plain = (list: { record: string; state: string; n: number; seconds: number }[]) =>
      list.map((row) => JSON.stringify(row)).sort();
    expect(
      plain(
        usage.states.rows.map(({ recordId, state, times, seconds }) => ({
          ...{ record: recordId, state, n: times, seconds },
        })),
      ),
    ).toEqual(
      plain(
        rows.map(({ record, state, n, seconds }) => ({
          ...{ record, state, n: Number(n), seconds: Number(seconds) },
        })),
      ),
    );
    expect(usage.states).toMatchObject({ hidden: 0, deleted: 2 });
    expect(usage.states.rows.filter((row) => row.now).map(({ name }) => name)).toEqual(["Stays"]);
    // Of a stay that began before today only today's part counts: since midnight in Istanbul.
    const today = await setup.usageRecords(admin, blueprint, "today");
    expect(today.states.rows).toMatchObject([{ name: "Stays", times: 1, seconds: 12 * 3600 }]);
  });

  it("names only the records the reader may open and says how many others there are", async () => {
    const all = await setup.usageRecords(admin, blueprint);
    expect(all.active.rows).toMatchObject([
      { name: "Stays", state: "Contacted", steps: 1, since: "2026-11-30T21:30:00.000Z" },
    ]);
    expect(all.completed.rows.map(({ name }) => name)).toEqual(["Quick", "Loops"]);
    expect(all.completed.rows.map(({ times }) => times)).toEqual([1, 2]);
    const part = await setup.usageRecords(member, blueprint);
    expect(part.completed).toMatchObject({ hidden: 1, rows: [{ name: "Quick" }] });
    expect(JSON.stringify(part)).not.toContain("Loops");
    expect(JSON.stringify(part)).not.toContain(id.loops);
    // The totals are the same for both.
    expect((await report(member)).completed).toBe(3);
  });

  it("keeps the figures of a blueprint that was deleted", async () => {
    expect(await report(admin, "all", removed)).toMatchObject({
      ...{ name: "Short lived", module: "Leads", deleted: true, enabled: false },
      ...{ entered: 1, left: 1, active: 0, gone: 0 },
      states: [{ value: "Junk Lead", time: { count: 1, average: 3600 } }],
    });
  });

  it("counts the records of a module by their blueprint", async () => {
    const [row] = await sql<{ n: string }>(
      `SELECT count(*) AS n FROM record_store_entries
        WHERE organization_id = $1 AND kind = 'record' AND module = 'Leads'`,
    );
    const total = Number(row?.n);
    const modules = await setup.usageModules(admin);
    expect(modules.find(({ module }) => module === "Leads")).toMatchObject({
      ...{ total, none: total - 1 },
      blueprints: expect.arrayContaining([{ id: blueprint, name: "Leads, new", records: 1 }]),
    });
  });
});
