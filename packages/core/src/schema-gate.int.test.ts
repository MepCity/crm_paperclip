import { randomBytes } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb, createDb, type Database, schema } from "@crm/db";
import { defaultMigrationsDir, runMigrations } from "@crm/db/migrate";
import { createTenantDatabase } from "@crm/db/tenancy";
import { dropDatabase, withDatabase } from "@crm/db/testing";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { HandlerRegistry, JobCatalog, JobExecutionError, PostgresJobQueue, Worker } from "./jobs";
import { createSchemaGate, missingMigrations } from "./schema-gate";
import { systemOrgContext, withOrg } from "./tenancy";
import { createTestOrganization } from "./testing";

// A database of its own that lacks the newest migration; the others of this run stay as they are.
const name = `crm_gate_${randomBytes(6).toString("hex")}`;
const adminUrl = inject("crmAdminUrl" as never) as string;
let url: string;
let newer: string;
let all: string[];
let leftOut: string;
let app: Database;

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  url = withDatabase(adminUrl, name);
  // One migration more than there are. None of the real ones is left out: a new organization may
  // need any of them.
  const real = (await readdir(defaultMigrationsDir)).filter((file) => file.endsWith(".sql")).sort();
  leftOut = "9999_newest.sql";
  all = [...real, leftOut];
  newer = await mkdtemp(path.join(tmpdir(), "crm-newer-"));
  for (const file of real)
    await copyFile(path.join(defaultMigrationsDir, file), path.join(newer, file));
  await writeFile(path.join(newer, leftOut), "SELECT 1;\n");
  await runMigrations(url);
  // Everything of this file works on that database; the role of the application reads the level.
  process.env.DATABASE_URL = url;
  const runtime = new URL(url);
  runtime.username = "crm_app";
  runtime.password = "test-runtime";
  app = createDb(runtime.toString());
});

afterAll(async () => {
  if (app) await closeDb(app);
  await rm(newer, { recursive: true, force: true });
  await dropDatabase(adminUrl, name);
});

it("keeps waiting work until the migrations are applied, then does it", async () => {
  const { ctx } = await createTestOrganization();
  const catalog = new JobCatalog([
    { kind: "work", version: 1, referenceKeys: ["itemId"], retrySafe: true },
  ]);
  const queue = new PostgresJobQueue(catalog);
  const job = await queue.enqueue(
    { organizationId: ctx.orgId },
    { kind: "work", payloadVersion: 1, payload: { itemId: "a" }, idempotencyKey: "a" },
  );
  const worker = new Worker({
    queue,
    catalog,
    workerId: "gate",
    pollMs: 20,
    handlers: new HandlerRegistry([
      { kind: "work", version: 1, isCurrent: async () => true, run: async () => {} },
    ]),
  });
  const gate = createSchemaGate({
    required: all,
    missing: (required) => missingMigrations(required, app),
    retryMs: 50,
    log: () => {},
  });
  await gate.whenReady(() => worker.start());
  expect(await gate.state()).toBe("database_update_required");
  expect(await missingMigrations(all, app)).toEqual([leftOut]);
  expect((await queue.get(job, job.id))?.status).toBe("queued");

  // Two installations run the command at the same moment.
  const [one, two] = await Promise.all([runMigrations(url, newer), runMigrations(url, newer)]);
  expect([...one.applied, ...two.applied]).toEqual([leftOut]);

  await expect.poll(async () => (await queue.get(job, job.id))?.status).toBe("succeeded");
  expect(await gate.state()).toBe("ready");
  // The right to read the level does not make the record guard refuse the role.
  await createTenantDatabase(app.$client, []);
  // A database that is ahead of the code serves the older version.
  expect(await missingMigrations(all.slice(0, -5), app)).toEqual([]);
  await worker.stop();
});

it("does not use up a job that the database failed", async () => {
  const { ctx } = await createTestOrganization();
  const catalog = new JobCatalog([
    { kind: "work", version: 1, referenceKeys: ["itemId"], retrySafe: true },
  ]);
  let now = Date.now();
  const queue = new PostgresJobQueue(catalog, () => now);
  const job = await queue.enqueue(
    { organizationId: ctx.orgId },
    {
      kind: "work",
      payloadVersion: 1,
      payload: { itemId: "b" },
      idempotencyKey: "b",
      runAt: now,
      maxAttempts: 1,
    },
  );
  let broken = true;
  const worker = new Worker({
    queue,
    catalog,
    workerId: "broken",
    pollMs: 20,
    handlers: new HandlerRegistry([
      {
        kind: "work",
        version: 1,
        isCurrent: async () => true,
        run: async () => {
          if (!broken) return;
          // Wrapped as the handlers of the application do it.
          try {
            await app.execute("select * from no_such_table");
          } catch (error) {
            throw new JobExecutionError({ code: "transient", retryable: true }, error);
          }
        },
      },
    ]),
  });
  worker.start();
  const read = () =>
    withOrg(systemOrgContext(ctx.orgId), async (tx) => {
      const [row] = await tx.select().from(schema.jobs).where(eq(schema.jobs.id, job.id));
      return row;
    });
  await expect.poll(async () => (await read())?.lastErrorCode).toBe("database_unavailable");
  expect(await read()).toMatchObject({ status: "queued", attempts: 0 });
  broken = false;
  now += 60_000;
  await expect.poll(async () => (await read())?.status).toBe("succeeded");
  await worker.stop();
});
