import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it, vi } from "vitest";
import { closeDb, createDb, type Database, defaultPoolSettings } from "./client";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "");
});
afterAll(() => closeDb(db));

/** Ends a connection from outside, as a restart of the server or a time limit does. */
async function cut(pid: number) {
  const admin = new pg.Client({ connectionString: inject("crmAdminUrl") });
  await admin.connect();
  await admin.query("SELECT pg_terminate_backend($1)", [pid]).finally(() => admin.end());
}

it("outlives a connection that is lost between two queries of a transaction", async () => {
  const uncaught = vi.fn();
  process.prependListener("uncaughtException", uncaught);
  const client = await db.$client.connect();
  try {
    const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
    await client.query("BEGIN");
    const ended = new Promise((resolve) => client.once("end", resolve));
    await cut(rows[0].pid);
    await ended;
    await expect(client.query("SELECT 1")).rejects.toThrow();
  } finally {
    client.release();
    process.removeListener("uncaughtException", uncaught);
  }
  expect(uncaught).not.toHaveBeenCalled();
  expect((await db.$client.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
});

/** With one connection, a next transaction shows that the lost one did not keep its place. */
async function withOne(work: (one: Database) => Promise<void>) {
  const one = createDb(process.env.DATABASE_URL ?? "", {
    ...defaultPoolSettings,
    max: 1,
    connectionTimeoutMillis: 2_000,
  });
  await work(one);
  const next = await one.transaction((tx) =>
    tx.execute(sql`SELECT coalesce(current_setting('app.org_id', true), '') AS org`),
  );
  expect(next.rows).toEqual([{ org: "" }]);
  await closeDb(one);
}

it("gives the place of a connection back that is lost before its transaction begins", () =>
  withOne(async (one) => {
    await one.execute(sql`SELECT 1`);
    one.$client.once("acquire", (client) => {
      (client as unknown as { connection: pg.Connection }).connection.stream.destroy();
    });
    const work = vi.fn();
    await expect(one.transaction(work)).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
  }));

it("keeps nothing of a transaction whose connection is lost during COMMIT", async () => {
  await db.execute(sql`CREATE TABLE cut_rows (id int)`);
  await db.execute(sql`CREATE FUNCTION wait_a_little() RETURNS trigger LANGUAGE plpgsql
    AS $$BEGIN PERFORM pg_sleep(5); RETURN NULL; END$$`);
  await db.execute(sql`CREATE CONSTRAINT TRIGGER wait_at_commit AFTER INSERT ON cut_rows
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wait_a_little()`);
  await withOne(async (one) => {
    let ended: Promise<void> | undefined;
    const lost = one.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.org_id', 'somebody', true)`);
      await tx.execute(sql`INSERT INTO cut_rows VALUES (1)`);
      const { rows } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      ended = new Promise((resolve) => setTimeout(resolve, 200)).then(() => cut(rows[0]?.pid ?? 0));
    });
    await expect(lost).rejects.toThrow();
    await ended;
  });
  expect((await db.execute(sql`SELECT id FROM cut_rows`)).rows).toEqual([]);
});
