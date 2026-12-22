import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { InMemoryCustomizationAdapter } from "../../core/src/customization/memory";
import { dashboardContract } from "../../core/src/dashboards/contract-suite";
import { fixtureMetadataBaselines } from "../../core/src/records/fixture/metadata-projection";
import { createPostgresDashboardRepository } from "./dashboards";
import { createTenantDatabase } from "./tenancy";

let admin: pg.Client;
let pool: pg.Pool;
let db: Awaited<ReturnType<typeof createTenantDatabase>>;
beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query("alter role crm_app password 'test-runtime'");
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
  await admin.query("truncate dashboards,dashboard_user_state");
  return {
    repository: createPostgresDashboardRepository(db),
    customization: new InMemoryCustomizationAdapter(fixtureMetadataBaselines()),
  };
});
