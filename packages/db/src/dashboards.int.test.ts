import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { InMemoryCustomizationAdapter } from "../../core/src/customization/memory";
import { dashboardContract, dashboardInput } from "../../core/src/dashboards/contract-suite";
import { context } from "../../core/src/definitions/contract-suite";
import { fixtureMetadataBaselines } from "../../core/src/records/fixture/metadata-projection";
import { createPostgresDashboardRepository } from "./dashboards";
import { createTenantDatabase } from "./tenancy";

let admin: pg.Client;
let pool: pg.Pool;
let db: Awaited<ReturnType<typeof createTenantDatabase>>;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  db = await createTenantDatabase(pool, []);
});
afterAll(async () => {
  await pool?.end();
  await admin?.end();
});

dashboardContract("Postgres dashboards", async () => {
  await admin.query("truncate dashboards,deleted_dashboard_components,dashboard_user_state");
  return {
    repository: createPostgresDashboardRepository(db),
    customization: new InMemoryCustomizationAdapter(fixtureMetadataBaselines()),
  };
});

it("removes for good what was deleted more than 30 days ago", async () => {
  await admin.query("truncate dashboards,deleted_dashboard_components,dashboard_user_state");
  const repository = createPostgresDashboardRepository(db);
  const ctx = { ...context, role: "admin" as const };
  const make = (name: string, key: string) =>
    repository.create(ctx, { ...dashboardInput, name }, key);
  const kept = await make("Kept", "kept");
  const old = await make("Old", "old");
  const ready = await make("Ready", "ready:first");
  const live = await make("Live", "live");
  await repository.update(
    ctx,
    { ...dashboardInput, name: "Live", components: [], id: live.id },
    1,
    {
      deleted: dashboardInput.components,
    },
  );
  for (const { id } of [kept, old, ready]) await repository.remove(ctx, id);
  await admin.query(
    "update dashboards set deleted_at=now()-interval '31 days' where id=any($1::uuid[])",
    [[old.id, ready.id]],
  );
  await admin.query("update deleted_dashboard_components set deleted_at=now()-interval '31 days'");
  const { dashboards, components } = await repository.trash(ctx, 30);
  expect(dashboards.map(({ dashboard, deletedBy }) => [dashboard.id, deletedBy])).toEqual([
    [kept.id, ctx.userId],
  ]);
  expect(components).toEqual([]);
  // Nobody has to open the trash for that.
  await repository.clean({ ...ctx, orgId: "00000000-0000-4000-8000-0000000000ff" }, 30);
  expect((await admin.query("select 1 from dashboards")).rowCount).toBe(4);
  await repository.clean(ctx, 30);
  const { rows } = await admin.query("select name from dashboards order by name");
  // The row of the ready-made one keeps it deleted.
  expect(rows.map(({ name }) => name)).toEqual(["Kept", "Live", "Ready"]);
  const parts = await admin.query("select 1 from deleted_dashboard_components");
  expect(parts.rowCount).toBe(0);
  await repository.purge(ctx, kept.id, 30);
  expect((await repository.trash(ctx, 30)).dashboards).toEqual([]);
});
