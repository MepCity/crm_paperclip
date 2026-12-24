import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getDb } from "../database";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { createTestOrganization } from "../testing";
import { listRoles, previewHierarchy, saveHierarchy } from "./admin";
import { getAccessSnapshot } from "./context";
import { buildAccessSnapshot } from "./evaluate";
import { loadAccessData } from "./store";

/** People per level: 1,000 in 8 levels. */
const LEVELS = [1, 3, 9, 27, 80, 180, 300, 400];
const RECORDS = 50_000;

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

const timed = async <T>(work: () => Promise<T> | T): Promise<[T, number]> => {
  const start = performance.now();
  const value = await work();
  return [value, Math.round((performance.now() - start) * 10) / 10];
};

it("answers for 1,000 people in 8 levels and 50,000 records", { timeout: 180_000 }, async () => {
  const { ctx } = await createTestOrganization();
  const manager = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id;
  const { rows } = await getDb().execute(sql`
    INSERT INTO users (name, email)
    SELECT 'Person ' || n, 'speed-' || ${ctx.orgId}::text || '-' || n || '@example.test'
    FROM generate_series(1, 1000) n RETURNING id`);
  const ids = rows.map((row) => String(row.id));
  // Everybody of a level reports to somebody of the level above, spread evenly.
  const managers: (string | null)[] = [];
  const firsts: number[] = [];
  let start = 0;
  LEVELS.forEach((size, level) => {
    firsts.push(start);
    for (let index = 0; index < size; index++)
      managers.push(
        level ? (ids[(firsts[level - 1] ?? 0) + (index % (LEVELS[level - 1] ?? 1))] ?? null) : null,
      );
    start += size;
  });
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`
      INSERT INTO memberships (organization_id, user_id, role)
      SELECT ${ctx.orgId}::uuid, id, 'member' FROM unnest(${sql.param(ids)}::uuid[]) id`);
    await tx.execute(sql`
      INSERT INTO member_access (organization_id, user_id, profile_id, role_id, reports_to)
      SELECT ${ctx.orgId}::uuid, p.id, a.id, ${manager}::uuid, p.manager
      FROM unnest(${sql.param(ids)}::uuid[], ${sql.param(managers)}::uuid[]) p(id, manager),
        access_profiles a WHERE a.organization_id = ${ctx.orgId}::uuid AND a.kind = 'standard'`);
  });
  const { id } = await createFixtureRecordService(ctx, { system: true }).create("Leads", {
    ...{ Last_Name: "Lead", Company: "Firm" },
  } as never);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
      INSERT INTO record_store_entries
        (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
      SELECT e.organization_id, e.kind, e.module, k.id::text,
        jsonb_set(jsonb_set(e.data, '{id}', to_jsonb(k.id)), '{fields,Owner}', to_jsonb(k.owner)),
        2, k.n
      FROM record_store_entries e, (
        SELECT n, gen_random_uuid() AS id,
          (${sql.param(ids)}::uuid[])[1 + n % 1000] AS owner FROM generate_series(1, ${RECORDS}) n
      ) k WHERE e.organization_id = ${ctx.orgId}::uuid AND e.kind = 'record' AND e.entry_key = ${id}`),
  );
  forgetRecordStoresForTests();
  const input = { kind: "reporting", unmanaged: "administrators" } as const;
  const [effect, preview] = await timed(() => previewHierarchy(ctx, input));
  const [, saved] = await timed(() => saveHierarchy(ctx, input, effect.version));
  // The administrator, not counted; all others lose or gain nothing but by the lines.
  expect(effect.unmanaged).toHaveLength(1);

  const figures: Record<string, unknown>[] = [];
  for (const [name, index] of [
    ["top", 0],
    ["fourth level", firsts[3] ?? 0],
    ["last level", firsts[7] ?? 0],
  ] as const) {
    const who = { ...ctx, userId: ids[index] ?? "", role: "member" } as OrgContext;
    const [data, read] = await timed(() =>
      withOrg(who, (tx) => loadAccessData(tx, who.orgId, who.userId)),
    );
    const [snapshot, built] = await timed(() => buildAccessSnapshot(data));
    const records = createFixtureRecordService(who, { access: () => getAccessSnapshot(who) });
    const [, first] = await timed(() =>
      records.list("Leads", { viewId: "all-leads", page: 1, perPage: 20 }),
    );
    const [page, again] = await timed(() =>
      records.list("Leads", { viewId: "all-leads", page: 1, perPage: 20 }),
    );
    expect(page.records).toHaveLength(20);
    figures.push({
      ...{ name, below: snapshot.subordinateUserIds.size, read, built, first, again },
    });
    expect(built).toBeLessThan(100);
    expect(again).toBeLessThan(1_500);
  }
  console.info(`preview ${preview} ms, switch ${saved} ms, ${JSON.stringify(figures)}`);
  expect(figures[0]?.below).toBe(999);
  expect(figures[2]?.below).toBe(0);
  expect(preview).toBeLessThan(3_000);
});
