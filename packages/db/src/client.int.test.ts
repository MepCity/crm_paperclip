import pg from "pg";

import { afterAll, beforeAll, expect, inject, it, vi } from "vitest";
import { closeDb, createDb, type Database } from "./client";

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
