import { FUNCTION_PERIODS, Functions } from "@crm/core/functions";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { jobQueue } from "./queue";

/** The analysis of functions, against what PostgreSQL counts in the calls themselves. */
const NOW = new Date("2026-12-24T10:20:00Z");
let pool: Pool;
beforeAll(() => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
});
afterAll(() => pool.end());

const functions = new Functions({
  ...{ records: (ctx) => getRecordService(ctx), jobQueue, now: () => NOW },
});
const make = async (
  ctx: Parameters<typeof functions.create>[0],
  apiName: string,
  category: string,
) => functions.create(ctx, { name: apiName, apiName, description: "", category });

/** Times around every border: the hour, midnight in several places, 7, 30 and 90 days. */
const AGO = [
  ...["0 min", "19 min", "20 min", "21 min", "10 hours 19 min", "10 hours 21 min", "23 hours"],
  ...[
    "24 hours",
    "24 hours 1 min",
    "3 days",
    "6 days 10 hours",
    "6 days 23 hours",
    "7 days 1 hour",
  ],
  ...["29 days 9 hours", "30 days", "89 days 2 hours", "89 days 12 hours", "91 days"],
];
const STATUSES = ["done", "failed", "done", "running", "done", "failed", "queued"];
const SOURCES = ["test", "schedule", "automation", "button", "test"];

async function setup() {
  const { ctx } = await createTestOrganization();
  const made = [
    await make(ctx, "one", "standalone"),
    await make(ctx, "two", "button"),
    await make(ctx, "gone", "automation"),
  ];
  let count = 0;
  for (const fn of made)
    for (const ago of AGO) {
      await pool.query(
        `INSERT INTO function_runs (organization_id, function_id, category, source, status, user_id, created_at, record_module)
          VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz - $8::interval, $9)`,
        [
          ...[ctx.orgId, fn.id, fn.category, SOURCES[count % SOURCES.length]],
          ...[STATUSES[count % STATUSES.length], ctx.userId, NOW.toISOString(), ago],
          [null, "Leads", "Deals"][count % 3],
        ],
      );
      count++;
    }
  return { ctx, made };
}

it("counts calls by time, category and source like the database, wherever the reader is", async () => {
  const { ctx } = await setup();
  for (const timeZone of ["Europe/Istanbul", "Pacific/Kiritimati", "Etc/GMT+12", "Asia/Kolkata"])
    for (const period of FUNCTION_PERIODS) {
      const usage = await functions.usage({ ...ctx, timeZone }, period);
      const unit = period === "last24" ? "hour" : "day";
      const from =
        period === "last24"
          ? "$2::timestamptz - interval '24 hours'"
          : `(date_trunc('day', $2::timestamptz AT TIME ZONE $3) - interval '${Number(period.slice(4)) - 1} days') AT TIME ZONE $3`;
      const { rows } = await pool.query(
        `SELECT to_char(date_trunc('${unit}', created_at AT TIME ZONE $3), 'YYYY-MM-DD HH24') AS at,
            category, source, status, count(*)::int AS n
          FROM function_runs WHERE organization_id = $1 AND created_at BETWEEN (${from}) AND $2
          GROUP BY 1, 2, 3, 4`,
        [ctx.orgId, NOW.toISOString(), timeZone],
      );
      const sums = (key: "at" | "category" | "source") => {
        const found: Record<string, { done: number; failed: number; open: number }> = {};
        for (const row of rows) {
          found[row[key]] ??= { done: 0, failed: 0, open: 0 };
          const count = found[row[key]];
          if (count)
            count[(["done", "failed"] as const).find((id) => id === row.status) ?? "open"] += row.n;
        }
        return found;
      };
      const bars: ReturnType<typeof sums> = {};
      for (const { from: start, to: _to, ...count } of usage.times) {
        if (!(count.done + count.failed + count.open)) continue;
        const { rows: named } = await pool.query(
          `SELECT to_char(date_trunc('${unit}', $1::timestamptz AT TIME ZONE $2), 'YYYY-MM-DD HH24') AS at`,
          [start, timeZone],
        );
        bars[named[0].at] = count;
      }
      const where = `${timeZone} ${period}`;
      expect({ where, bars }).toEqual({ where, bars: sums("at") });
      expect(
        Object.fromEntries(usage.categories.map(({ category, ...count }) => [category, count])),
      ).toEqual(sums("category"));
      expect(
        Object.fromEntries(usage.sources.map(({ source, ...count }) => [source, count])),
      ).toEqual(sums("source"));
      const each = await pool.query(
        `SELECT f.id, r.record_module AS module, count(*)::int AS n FROM function_runs r
          JOIN functions f ON f.id = r.function_id
          WHERE r.organization_id = $1 AND r.created_at BETWEEN (${from}) AND $2
            AND $3::text IS NOT NULL GROUP BY 1, 2`,
        [ctx.orgId, NOW.toISOString(), timeZone],
      );
      const totals = (key: "id" | "module") => {
        const found: Record<string, number> = {};
        for (const row of each.rows) if (row[key]) found[row[key]] = (found[row[key]] ?? 0) + row.n;
        return found;
      };
      const sum = (count: { done: number; failed: number; open: number }) =>
        count.done + count.failed + count.open;
      expect(Object.fromEntries(usage.functions.map((row) => [row.id, sum(row)]))).toEqual(
        totals("id"),
      );
      expect(Object.fromEntries(usage.modules.map((row) => [row.module, sum(row)]))).toEqual(
        totals("module"),
      );
      const all = rows.reduce((sum, { n }) => sum + n, 0);
      expect(usage.total.done + usage.total.failed + usage.total.open).toBe(all);
      expect(usage.times).toHaveLength(period === "last24" ? 25 : Number(period.slice(4)));
    }
});

it("goes on counting the calls of a deleted function, for as long as others", async () => {
  const { ctx, made } = await setup();
  const before = await functions.usage(ctx, "last90");
  const gone = made[2];
  if (!gone) throw new Error("The function is missing.");
  await functions.remove(ctx, gone.id);
  const stored = async (table: string) =>
    (
      await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE organization_id = $1`, [
        ctx.orgId,
      ])
    ).rows[0].n;
  expect(await stored("function_runs")).toBe(2 * AGO.length);
  const after = await functions.usage(ctx, "last90");
  // Which function it was and for which module is not kept.
  expect(after.functions).toEqual(before.functions.filter(({ id }) => id !== gone.id));
  expect(after).toEqual({ ...before, functions: after.functions, modules: after.modules });
  await functions.recover(ctx.orgId);
  // Only the one that is 91 days old went away.
  expect(await stored("deleted_function_runs")).toBe(AGO.length - 1);
  expect(await functions.usage(ctx, "last90")).toEqual(after);
});

it("remembers the category a function had when it was called", async () => {
  const { ctx } = await createTestOrganization();
  const real = getFunctions();
  const fn = await make(ctx, "moves", "standalone");
  const run = () => real.test(ctx, fn.id, { code: "return 1", arguments: [] }, {});
  await run();
  await pool.query("UPDATE functions SET category = 'button' WHERE id = $1", [fn.id]);
  await run();
  const { categories, sources, total } = await real.usage(ctx, "last24");
  expect(categories).toHaveLength(2);
  expect(sources).toEqual([{ source: "test", done: 2, failed: 0, open: 0 }]);
  expect(total).toEqual({ done: 2, failed: 0, open: 0 });
});

it("shows the analysis to administrators only, and only their own organization", async () => {
  const { ctx } = await setup();
  const { ctx: member } = await addTestMember(ctx, "member");
  await expect(functions.usage(member, "last7")).rejects.toMatchObject({ code: "forbidden" });
  const { ctx: other } = await createTestOrganization();
  expect((await functions.usage(other, "last90")).total).toEqual({ done: 0, failed: 0, open: 0 });
});
